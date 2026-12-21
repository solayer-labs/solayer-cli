import assert from "node:assert/strict";
import test from "node:test";
import {
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  SystemProgram,
  Transaction,
  VersionedTransaction,
} from "@solana/web3.js";
import { applyUnrestakeComputeBudget } from "../restaking/utils/computeBudget";

const payer = new PublicKey(new Uint8Array(32).fill(7));
const blockhash = "11111111111111111111111111111111";
const transfer = SystemProgram.transfer({
  fromPubkey: payer,
  toPubkey: SystemProgram.programId,
  lamports: 1,
});

function transaction() {
  return new Transaction({ feePayer: payer, recentBlockhash: blockhash }).add(transfer);
}

test("simulates the full unsigned message and rounds the 10% margin up", async () => {
  const tx = transaction();
  const expected = transaction();
  expected.instructions.unshift(
    ComputeBudgetProgram.setComputeUnitLimit({ units: 500_000 }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 200_000 }),
  );
  let request;
  const connection = new Connection("https://rpc.invalid", {
    fetch: async (_, init) => {
      request = JSON.parse(String(init.body));
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: request.id,
          result: { context: { slot: 1 }, value: { unitsConsumed: 123_456, err: null, logs: [] } },
        }),
      );
    },
  });
  await applyUnrestakeComputeBudget(connection, tx);

  assert.equal(request.method, "simulateTransaction");
  const [encoded, config] = request.params;
  assert.equal(config.sigVerify, false);
  assert.equal(config.replaceRecentBlockhash, true);
  const unsigned = new VersionedTransaction(expected.compileMessage());
  assert.equal(encoded, Buffer.from(unsigned.serialize()).toString("base64"));
  assert.deepEqual(tx.instructions, [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 135_802 }),
    expected.instructions[1],
    transfer,
  ]);
  assert.equal(tx.recentBlockhash, blockhash);
});

test("caps the margin and preserves the previous budget if simulation is unavailable", async () => {
  for (const value of [
    { unitsConsumed: 499_999, err: null },
    { unitsConsumed: 100_000, err: "BlockhashNotFound" },
    { unitsConsumed: undefined, err: null },
    { unitsConsumed: 0, err: null },
    { unitsConsumed: -1, err: null },
    { unitsConsumed: NaN, err: null },
    null,
  ]) {
    const tx = transaction();
    await applyUnrestakeComputeBudget(
      {
        simulateTransaction: async () => {
          if (!value) throw new Error("RPC unavailable");
          return { context: { slot: 1 }, value: { ...value, logs: null } };
        },
      },
      tx,
    );
    assert.deepEqual(tx.instructions, [
      ComputeBudgetProgram.setComputeUnitLimit({ units: 500_000 }),
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 200_000 }),
      transfer,
    ]);
  }
});
