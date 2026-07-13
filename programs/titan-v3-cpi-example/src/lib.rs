#![allow(unexpected_cfgs)]
#![allow(clippy::needless_lifetimes)]
use anchor_lang::prelude::*;

pub mod constant;
pub mod swap;
pub use swap::*;

declare_id!("CT5LPbvDJSxHZr2k4AHaC5zJwSWGCywFm3rduLUh9keZ");

#[program]
pub mod titan_v3_cpi_example {
    use super::*;

    pub fn swap<'info>(
        ctx: Context<'_, '_, '_, 'info, Swap<'info>>,
        swap_data: Vec<u8>,
        amount: u64,
        expected_amount_out: u64,
        slippage_threshold_bps: u16,
    ) -> Result<()> {
        ctx.accounts.check_amount_and_expected_out(
            &swap_data,
            amount,
            expected_amount_out,
            slippage_threshold_bps,
        )?;
        ctx.accounts.titan_swap(
            &swap_data,
            ctx.remaining_accounts,
            &[ctx.bumps.protocol_authority],
        )
    }
}
