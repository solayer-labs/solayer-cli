import assert from "node:assert/strict";
import { test } from "node:test";
import {
  compileTransaction,
  decompileTransactionMessage,
  getBase64EncodedWireTransaction,
  getCompiledTransactionMessageDecoder,
} from "@solana/kit";
import {
  Connection,
  Keypair,
  SystemProgram,
  TransactionInstruction,
} from "@solana/web3.js";
import {
  buildV1TransactionMessage,
  getV1TransactionConfig,
  sendAndConfirmV1Transaction,
  signV1Transaction,
} from "../utils/transaction-v1";

const payer = Keypair.fromSeed(new Uint8Array(32).fill(1));
const recipient = Keypair.fromSeed(new Uint8Array(32).fill(2));
const recentBlockhash = Keypair.fromSeed(
  new Uint8Array(32).fill(3)
).publicKey.toBase58();

test("builds a V1 message with native fee configuration", () => {
  const transfer = SystemProgram.transfer({
    fromPubkey: payer.publicKey,
    toPubkey: recipient.publicKey,
    lamports: 1,
  });
  const message = buildV1TransactionMessage(
    recentBlockhash,
    42,
    payer,
    [transfer],
    {
      computeUnitLimit: 100_001,
      microLamports: 50_000,
    }
  );
  const decoded = decompileTransactionMessage(
    getCompiledTransactionMessageDecoder().decode(
      compileTransaction(message).messageBytes
    )
  );

  assert.equal(decoded.version, 1);
  assert.deepEqual(decoded.config, {
    computeUnitLimit: 100_001,
    loadedAccountsDataSizeLimit: 4_000_000,
    priorityFeeLamports: BigInt(5_001),
  });
  assert.equal(decoded.instructions.length, 1);
  assert.equal(
    decoded.instructions[0]?.programAddress,
    SystemProgram.programId.toBase58()
  );
  assert.deepEqual(
    decoded.instructions[0]?.accounts.map((account) => account.address),
    [payer.publicKey.toBase58(), recipient.publicKey.toBase58()]
  );
});

test("validates V1 resource limits and priority fee inputs", () => {
  assert.throws(() => getV1TransactionConfig({ computeUnitLimit: 0 }));
  assert.throws(() => getV1TransactionConfig({ computeUnitLimit: 1_400_001 }));
  assert.throws(() =>
    getV1TransactionConfig({ computeUnitLimit: 1, microLamports: -1 })
  );
  assert.throws(() =>
    getV1TransactionConfig({
      computeUnitLimit: 1,
      loadedAccountsDataSizeLimit: 0,
    })
  );
  assert.deepEqual(
    getV1TransactionConfig({ computeUnitLimit: 1, microLamports: 0 }),
    {
      computeUnitLimit: 1,
      loadedAccountsDataSizeLimit: 4_000_000,
      priorityFeeLamports: BigInt(0),
    }
  );
});

test("signs a V1 message locally without an RPC request", async () => {
  const message = buildV1TransactionMessage(recentBlockhash, 42, payer, [], {
    computeUnitLimit: 1,
  });
  const signed = await signV1Transaction(message, [payer]);

  assert.equal(Object.keys(signed.signatures).length, 1);
  assert.ok(getBase64EncodedWireTransaction(signed).length > 0);
});

test("collects every required local signer", async () => {
  const instruction = new TransactionInstruction({
    programId: SystemProgram.programId,
    keys: [
      { pubkey: payer.publicKey, isSigner: true, isWritable: true },
      { pubkey: recipient.publicKey, isSigner: true, isWritable: false },
    ],
    data: Buffer.alloc(0),
  });
  const message = buildV1TransactionMessage(
    recentBlockhash,
    42,
    payer,
    [instruction],
    {
      computeUnitLimit: 1,
    }
  );
  const signed = await signV1Transaction(message, [payer, recipient]);

  assert.equal(Object.keys(signed.signatures).length, 2);
});

test("rejects an oversized V1 message before signing", () => {
  const instruction = new TransactionInstruction({
    programId: SystemProgram.programId,
    keys: Array.from({ length: 140 }, (_, index) => ({
      pubkey: Keypair.fromSeed(new Uint8Array(32).fill(index + 10)).publicKey,
      isSigner: false,
      isWritable: false,
    })),
    data: Buffer.alloc(500),
  });

  assert.throws(() =>
    buildV1TransactionMessage(recentBlockhash, 42, payer, [instruction], {
      computeUnitLimit: 1,
    })
  );
});

function mockConnection(result: unknown) {
  let sendCalls = 0;
  const connection = {
    confirmTransaction: async () => result,
    getLatestBlockhash: async () => ({
      blockhash: recentBlockhash,
      lastValidBlockHeight: 42,
    }),
    sendRawTransaction: async () => {
      sendCalls += 1;
      return "mock-signature";
    },
  } as unknown as Connection;
  return { connection, sendCalls: () => sendCalls };
}

test("throws when V1 confirmation reports an execution error", async () => {
  const rpc = mockConnection({
    context: { slot: 1 },
    value: { err: { InstructionError: [0, "Custom"] } },
  });

  await assert.rejects(
    sendAndConfirmV1Transaction(rpc.connection, [], [payer], {
      computeUnitLimit: 1,
    }),
    /failed confirmation/
  );
  assert.equal(rpc.sendCalls(), 1);
});

test("rejects a missing required signer before sending", async () => {
  const rpc = mockConnection({ context: { slot: 1 }, value: { err: null } });
  const missingSignerInstruction = new TransactionInstruction({
    programId: SystemProgram.programId,
    keys: [{ pubkey: recipient.publicKey, isSigner: true, isWritable: false }],
    data: Buffer.alloc(0),
  });

  await assert.rejects(
    sendAndConfirmV1Transaction(
      rpc.connection,
      [missingSignerInstruction],
      [payer],
      { computeUnitLimit: 1 }
    )
  );
  assert.equal(rpc.sendCalls(), 0);
});
