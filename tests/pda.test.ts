import assert from "node:assert/strict";
import { test } from "node:test";
import { PublicKey } from "@solana/web3.js";
import { BN } from "@project-serum/anchor";
import { PDA_SEED, PROGRAM_ID } from "../endoavs/utils/constants";
import { deriveEndoAvs } from "../endoavs/utils/pda";
import { SUSD_MINT, SUSD_POOL, USDC_MINT } from "../susd/utils/constants";
import { derivePoolAndProof } from "../susd/utils/pda";

test("endoAVS uses the mint as a raw 32-byte seed", async () => {
  for (const mint of [PublicKey.default, USDC_MINT, SUSD_MINT]) {
    const [expected] = PublicKey.findProgramAddressSync(
      [Buffer.from(PDA_SEED), mint.toBuffer()],
      PROGRAM_ID,
    );
    assert.ok((await deriveEndoAvs(mint)).equals(expected));
  }
});

for (const action of ["deposit", "withdraw"] as const) {
  test(`sUSD ${action} preserves the pool and big-endian proof seeds`, async () => {
    const [pool] = PublicKey.findProgramAddressSync(
      [Buffer.from("pool"), USDC_MINT.toBuffer(), SUSD_MINT.toBuffer()],
      SUSD_POOL,
    );
    const owner = new PublicKey(Uint8Array.from({ length: 32 }, (_, i) => i));
    for (const value of ["0", "1", "72623859790382856", "18446744073709551615"]) {
      const [proof] = PublicKey.findProgramAddressSync(
        [
          Buffer.from(`${action}_proof`),
          pool.toBuffer(),
          owner.toBuffer(),
          new BN(value).toArrayLike(Buffer, "be", 8),
        ],
        SUSD_POOL,
      );
      const result = await derivePoolAndProof(action, owner, BigInt(value));
      assert.ok(result.pool.equals(pool));
      assert.ok(result.proof.equals(proof));
    }
  });
}
