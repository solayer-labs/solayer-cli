import { address, getProgramDerivedAddress } from "@solana/kit";
import { PublicKey } from "@solana/web3.js";
import { PDA_SEED, PROGRAM_ID } from "./constants";

export async function deriveEndoAvs(mint: PublicKey) {
  const [endoAvs] = await getProgramDerivedAddress({
    programAddress: address(PROGRAM_ID.toBase58()),
    seeds: [PDA_SEED, mint.toBytes()],
  });
  return new PublicKey(endoAvs);
}
