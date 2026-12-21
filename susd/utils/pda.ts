import {
  address,
  Endian,
  getAddressEncoder,
  getProgramDerivedAddress,
  getU64Encoder,
} from "@solana/kit";
import { PublicKey } from "@solana/web3.js";
import { SUSD_MINT, SUSD_POOL, USDC_MINT } from "./constants";

const programAddress = address(SUSD_POOL.toBase58());
const nonceEncoder = getU64Encoder({ endian: Endian.Big });

export async function derivePoolAndProof(
  action: "deposit" | "withdraw",
  owner: PublicKey,
  nonce: bigint,
) {
  const [pool] = await getProgramDerivedAddress({
    programAddress,
    seeds: ["pool", USDC_MINT.toBytes(), SUSD_MINT.toBytes()],
  });
  const [proof] = await getProgramDerivedAddress({
    programAddress,
    seeds: [
      `${action}_proof`,
      getAddressEncoder().encode(pool),
      owner.toBytes(),
      nonceEncoder.encode(nonce),
    ],
  });
  return { pool: new PublicKey(pool), proof: new PublicKey(proof) };
}
