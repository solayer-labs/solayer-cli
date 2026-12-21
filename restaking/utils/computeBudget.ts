import {
  ComputeBudgetProgram,
  Connection,
  Transaction,
  VersionedTransaction,
} from "@solana/web3.js";

const MAX_UNRESTAKE_UNITS = 500_000;

// Call once on the complete, unsigned unstake transaction before signing.
export async function applyUnrestakeComputeBudget(
  connection: Pick<Connection, "simulateTransaction">,
  tx: Transaction,
): Promise<void> {
  tx.instructions.unshift(
    ComputeBudgetProgram.setComputeUnitLimit({ units: MAX_UNRESTAKE_UNITS }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 200_000 }),
  );

  // Simulate the legacy message without signing or mutating the blockhash used for submission.
  const unsigned = new VersionedTransaction(tx.compileMessage());
  const simulation = await connection
    .simulateTransaction(unsigned, { sigVerify: false, replaceRecentBlockhash: true })
    .catch(() => undefined);

  // Keep the existing budget if the RPC cannot provide a reliable estimate.
  const consumed = simulation?.value.unitsConsumed;
  if (
    simulation?.value.err !== null ||
    !consumed ||
    !Number.isSafeInteger(consumed) ||
    consumed < 0
  ) {
    return;
  }
  const units = Math.min(MAX_UNRESTAKE_UNITS, Math.ceil((consumed * 11) / 10));
  tx.instructions[0] = ComputeBudgetProgram.setComputeUnitLimit({ units });
}
