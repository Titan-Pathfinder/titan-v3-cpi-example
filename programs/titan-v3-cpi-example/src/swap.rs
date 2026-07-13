use anchor_lang::prelude::*;
use anchor_lang::solana_program::{instruction::Instruction, program::invoke_signed};
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{Mint, Token, TokenAccount};
use anchor_spl::token_2022::Token2022;
use std::mem::size_of;

use crate::constant::*;

#[derive(Accounts)]
pub struct Swap<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        mut,
        seeds = [b"protocol_authority"],
        bump
    )]
    pub protocol_authority: SystemAccount<'info>,
    pub input_mint: Account<'info, Mint>,
    #[account(
        mut,
        associated_token::mint = input_mint,
        associated_token::authority = protocol_authority
    )]
    pub input_vault: Account<'info, TokenAccount>,
    pub output_mint: Account<'info, Mint>,
    #[account(
        init_if_needed,
        payer = payer,
        associated_token::mint = output_mint,
        associated_token::authority = protocol_authority,
    )]
    pub output_vault: Account<'info, TokenAccount>,
    /// CHECK: Atlas PDA owned by the Titan program
    pub atlas: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
    pub token_2022_program: Program<'info, Token2022>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    #[account(address = TITAN_PROGRAM_ID)]
    /// CHECK: safe because of address constraint
    pub titan_program: UncheckedAccount<'info>,
}

impl<'info> Swap<'info> {
    pub fn check_amount_and_expected_out(
        &self,
        swap_data: &[u8],
        amount: u64,
        expected_amount_out: u64,
        slippage_threshold_bps: u16,
    ) -> Result<()> {
        if !swap_data.starts_with(&SWAP_ROUTE_V3_DISCRIMINATOR) {
            return Err(ProgramError::InvalidInstructionData.into());
        }

        // Titan swap_route_v3 data layout:
        // [1 discriminator][1 config][8 amount][8 expected_amount_out][2 slippage_threshold_bps]...
        let amount_offset = 2;
        let expected_out_offset = amount_offset + size_of::<u64>();
        let slippage_offset = expected_out_offset + size_of::<u64>();

        require_eq!(
            amount,
            u64::from_le_bytes(
                swap_data[amount_offset..amount_offset + size_of::<u64>()]
                    .try_into()
                    .unwrap()
            )
        );
        require_eq!(
            expected_amount_out,
            u64::from_le_bytes(
                swap_data[expected_out_offset..expected_out_offset + size_of::<u64>()]
                    .try_into()
                    .unwrap()
            )
        );
        require_eq!(
            slippage_threshold_bps,
            u16::from_le_bytes(
                swap_data[slippage_offset..slippage_offset + size_of::<u16>()]
                    .try_into()
                    .unwrap()
            )
        );

        Ok(())
    }

    pub fn titan_swap(
        &self,
        swap_data: &[u8],
        remaining_accounts: &[AccountInfo<'info>],
        bump: &[u8],
    ) -> Result<()> {
        let signer_seeds: [&[&[u8]]; 1] = [&[b"protocol_authority", bump]];

        // Build account infos for the CPI call.
        // Fixed accounts for Titan's swap_route_v3: payer, user, atlas,
        // input_token_account, output_token_account, token_program,
        // token_2022_program, system_program, associated_token_program.
        // The three optional accounts (token_ledger, provider_fee_receiver,
        // positive_slippage_fee_receiver — the Titan program ID is used as a
        // placeholder when unset) and the route accounts follow via
        // remaining_accounts.
        let mut account_infos = vec![
            self.payer.to_account_info(),              // payer
            self.protocol_authority.to_account_info(), // user
            self.atlas.to_account_info(),              // atlas
            self.input_vault.to_account_info(),        // input_token_account
            self.output_vault.to_account_info(),       // output_token_account
            self.token_program.to_account_info(),      // token_program
            self.token_2022_program.to_account_info(), // token_2022_program
            self.system_program.to_account_info(),     // system_program
            self.associated_token_program.to_account_info(), // associated_token_program
        ];
        account_infos.extend(
            remaining_accounts
                .iter()
                .map(|acc| AccountInfo { ..acc.clone() }),
        );

        // Build account metas for the CPI instruction
        let mut accounts = vec![
            AccountMeta::new(self.payer.key(), true), // payer (writable, signer)
            AccountMeta::new(self.protocol_authority.key(), true), // user (writable, signer)
            AccountMeta::new_readonly(self.atlas.key(), false), // atlas
            AccountMeta::new(self.input_vault.key(), false), // input_token_account
            AccountMeta::new(self.output_vault.key(), false), // output_token_account
            AccountMeta::new_readonly(self.token_program.key(), false), // token_program
            AccountMeta::new_readonly(self.token_2022_program.key(), false), // token_2022_program
            AccountMeta::new_readonly(self.system_program.key(), false), // system_program
            AccountMeta::new_readonly(self.associated_token_program.key(), false), // associated_token_program
        ];
        accounts.extend(remaining_accounts.iter().map(|acc| AccountMeta {
            pubkey: *acc.key,
            is_signer: false,
            is_writable: acc.is_writable,
        }));

        msg!("Performing a CPI with Titan swap_route_v3");

        let swap_ix = Instruction {
            program_id: self.titan_program.key(),
            accounts,
            data: swap_data.to_vec(),
        };

        invoke_signed(&swap_ix, &account_infos, &signer_seeds)?;

        Ok(())
    }
}
