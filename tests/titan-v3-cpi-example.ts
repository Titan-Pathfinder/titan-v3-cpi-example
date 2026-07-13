import * as anchor from "@coral-xyz/anchor";
import { Program, BN } from "@coral-xyz/anchor";
import { TitanV3CpiExample } from "../target/types/titan_v3_cpi_example";
import {
  createMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
} from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import { expect } from "chai";

const TITAN_PROGRAM_ID = new PublicKey(
  "T1TANpTeScyeqVzzgNViGDNrkQ6qHz9KrSBS4aNXvGT"
);
const SWAP_ROUTE_V3_DISCRIMINATOR = Buffer.from([42]);

describe("titan-v3-cpi-example", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace
    .titanV3CpiExample as Program<TitanV3CpiExample>;
  const payer = (provider.wallet as anchor.Wallet).payer;

  let inputMint: PublicKey;
  let outputMint: PublicKey;
  let protocolAuthority: PublicKey;
  let inputVault: PublicKey;
  let atlas: PublicKey;

  // Build a minimal Titan swap_route_v3 instruction data buffer
  function buildSwapData(
    amount: BN,
    expectedAmountOut: BN,
    slippageThresholdBps: number,
    discriminator: Buffer = SWAP_ROUTE_V3_DISCRIMINATOR
  ): Buffer {
    // Layout: [1 discriminator][1 config][8 amount][8 expected_amount_out]
    //         [2 slippage_threshold_bps][1 mints][2 fee_centi_bps][1 mesh_size][4 swaps_len]
    const data = Buffer.alloc(1 + 1 + 8 + 8 + 2 + 1 + 2 + 1 + 4);
    discriminator.copy(data, 0);
    data.writeUInt8(0, 1); // config
    data.writeBigUInt64LE(BigInt(amount.toString()), 2);
    data.writeBigUInt64LE(BigInt(expectedAmountOut.toString()), 10);
    data.writeUInt16LE(slippageThresholdBps, 18);
    data.writeUInt8(2, 20); // mints
    data.writeUInt16LE(0, 21); // fee_centi_bps
    data.writeUInt8(0, 23); // mesh_size
    data.writeUInt32LE(0, 24); // swaps length
    return data;
  }

  before(async () => {
    [protocolAuthority] = PublicKey.findProgramAddressSync(
      [Buffer.from("protocol_authority")],
      program.programId
    );

    [atlas] = PublicKey.findProgramAddressSync(
      [Buffer.from("atlas")],
      TITAN_PROGRAM_ID
    );

    inputMint = await createMint(
      provider.connection,
      payer,
      payer.publicKey,
      null,
      6
    );

    outputMint = await createMint(
      provider.connection,
      payer,
      payer.publicKey,
      null,
      6
    );

    // Create input vault ATA for protocol authority and fund it
    const inputVaultAccount = await getOrCreateAssociatedTokenAccount(
      provider.connection,
      payer,
      inputMint,
      protocolAuthority,
      true // allowOwnerOffCurve for PDA
    );
    inputVault = inputVaultAccount.address;

    await mintTo(
      provider.connection,
      payer,
      inputMint,
      inputVault,
      payer,
      1_000_000_000
    );
  });

  it("rejects swap data with wrong discriminator", async () => {
    const amount = new BN(1_000_000);
    const expectedAmountOut = new BN(900_000);
    const slippageBps = 50;
    const badDiscriminator = Buffer.from([0]);
    const swapData = buildSwapData(
      amount,
      expectedAmountOut,
      slippageBps,
      badDiscriminator
    );

    try {
      await program.methods
        .swap(swapData, amount, expectedAmountOut, slippageBps)
        .accounts({
          payer: payer.publicKey,
          inputMint,
          outputMint,
          atlas,
        })
        .rpc();
      expect.fail("Should have thrown an error");
    } catch (err) {
      expect(err.toString()).to.include("InvalidInstructionData");
    }
  });

  it("rejects swap data with mismatched amount", async () => {
    const amount = new BN(1_000_000);
    const expectedAmountOut = new BN(900_000);
    const slippageBps = 50;
    const swapData = buildSwapData(amount, expectedAmountOut, slippageBps);
    const wrongAmount = new BN(2_000_000);

    try {
      await program.methods
        .swap(swapData, wrongAmount, expectedAmountOut, slippageBps)
        .accounts({
          payer: payer.publicKey,
          inputMint,
          outputMint,
          atlas,
        })
        .rpc();
      expect.fail("Should have thrown an error");
    } catch (err) {
      // require_eq! produces an AnchorError with code 2501
      expect(err.error.errorCode.number).to.equal(2501);
    }
  });

  it("rejects swap data with mismatched expected_amount_out", async () => {
    const amount = new BN(1_000_000);
    const expectedAmountOut = new BN(900_000);
    const slippageBps = 50;
    const swapData = buildSwapData(amount, expectedAmountOut, slippageBps);
    const wrongExpectedOut = new BN(800_000);

    try {
      await program.methods
        .swap(swapData, amount, wrongExpectedOut, slippageBps)
        .accounts({
          payer: payer.publicKey,
          inputMint,
          outputMint,
          atlas,
        })
        .rpc();
      expect.fail("Should have thrown an error");
    } catch (err) {
      expect(err.error.errorCode.number).to.equal(2501);
    }
  });

  it("rejects swap data with mismatched slippage_threshold_bps", async () => {
    const amount = new BN(1_000_000);
    const expectedAmountOut = new BN(900_000);
    const slippageBps = 50;
    const swapData = buildSwapData(amount, expectedAmountOut, slippageBps);
    const wrongSlippageBps = 100;

    try {
      await program.methods
        .swap(swapData, amount, expectedAmountOut, wrongSlippageBps)
        .accounts({
          payer: payer.publicKey,
          inputMint,
          outputMint,
          atlas,
        })
        .rpc();
      expect.fail("Should have thrown an error");
    } catch (err) {
      expect(err.error.errorCode.number).to.equal(2501);
    }
  });

  it("passes validation with correct data (fails at CPI since Titan is not on localnet)", async () => {
    const amount = new BN(1_000_000);
    const expectedAmountOut = new BN(900_000);
    const slippageBps = 50;
    const swapData = buildSwapData(amount, expectedAmountOut, slippageBps);

    try {
      await program.methods
        .swap(swapData, amount, expectedAmountOut, slippageBps)
        .accounts({
          payer: payer.publicKey,
          inputMint,
          outputMint,
          atlas,
        })
        .rpc();
      expect.fail("Should have thrown (Titan not on localnet)");
    } catch (err) {
      const errStr = err.toString();
      // Validation passed — error should NOT be about invalid data or constraint violations
      expect(errStr).to.not.include("InvalidInstructionData");
      expect(errStr).to.not.include("ConstraintRaw");
    }
  });
});
