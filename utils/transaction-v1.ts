import {
  AccountRole,
  addSignersToTransactionMessage,
  address,
  appendTransactionMessageInstructions,
  assertIsTransactionMessageWithinSizeLimit,
  blockhash,
  createKeyPairSignerFromBytes,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  pipe,
  setTransactionMessageConfig,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Instruction,
} from "@solana/kit";
import { Connection, Keypair, TransactionInstruction } from "@solana/web3.js";

export const DEFAULT_LOADED_ACCOUNTS_DATA_SIZE_LIMIT = 4_000_000;

type TransactionConfig = { computeUnitLimit: number } & {
  loadedAccountsDataSizeLimit: number;
  priorityFeeLamports?: bigint;
};

export interface V1TransactionOptions {
  computeUnitLimit: number;
  loadedAccountsDataSizeLimit?: number;
  microLamports?: number;
}

function accountRole(isSigner: boolean, isWritable: boolean): AccountRole {
  if (isSigner)
    return isWritable
      ? AccountRole.WRITABLE_SIGNER
      : AccountRole.READONLY_SIGNER;
  return isWritable ? AccountRole.WRITABLE : AccountRole.READONLY;
}

function toKitInstruction(instruction: TransactionInstruction): Instruction {
  return {
    programAddress: address(instruction.programId.toBase58()),
    accounts: instruction.keys.map(({ pubkey, isSigner, isWritable }) => ({
      address: address(pubkey.toBase58()),
      role: accountRole(isSigner, isWritable),
    })),
    data: new Uint8Array(instruction.data),
  };
}

export function getV1TransactionConfig({
  computeUnitLimit,
  loadedAccountsDataSizeLimit = DEFAULT_LOADED_ACCOUNTS_DATA_SIZE_LIMIT,
  microLamports,
}: V1TransactionOptions): TransactionConfig {
  if (
    !Number.isInteger(computeUnitLimit) ||
    computeUnitLimit < 1 ||
    computeUnitLimit > 1_400_000
  ) {
    throw new RangeError(
      "computeUnitLimit must be an integer from 1 through 1400000"
    );
  }
  if (
    !Number.isInteger(loadedAccountsDataSizeLimit) ||
    loadedAccountsDataSizeLimit < 1 ||
    loadedAccountsDataSizeLimit > 0xffffffff
  ) {
    throw new RangeError("loadedAccountsDataSizeLimit must be a positive u32");
  }

  const transactionConfig: TransactionConfig = {
    computeUnitLimit,
    loadedAccountsDataSizeLimit,
  };
  if (microLamports !== undefined) {
    if (!Number.isSafeInteger(microLamports) || microLamports < 0) {
      throw new RangeError("microLamports must be a non-negative safe integer");
    }
    transactionConfig.priorityFeeLamports =
      (BigInt(microLamports) * BigInt(computeUnitLimit) + BigInt(999_999)) /
      BigInt(1_000_000);
  }
  return transactionConfig;
}

export function buildV1TransactionMessage(
  recentBlockhash: string,
  lastValidBlockHeight: number,
  payer: Keypair,
  instructions: readonly TransactionInstruction[],
  options: V1TransactionOptions
) {
  const message = pipe(
    createTransactionMessage({ version: 1 }),
    (transaction) =>
      setTransactionMessageFeePayer(
        address(payer.publicKey.toBase58()),
        transaction
      ),
    (transaction) =>
      setTransactionMessageLifetimeUsingBlockhash(
        {
          blockhash: blockhash(recentBlockhash),
          lastValidBlockHeight: BigInt(lastValidBlockHeight),
        },
        transaction
      ),
    (transaction) =>
      appendTransactionMessageInstructions(
        instructions.map(toKitInstruction),
        transaction
      ),
    (transaction) =>
      setTransactionMessageConfig(getV1TransactionConfig(options), transaction)
  );
  assertIsTransactionMessageWithinSizeLimit(message);
  return message;
}

export async function signV1Transaction(
  message: ReturnType<typeof buildV1TransactionMessage>,
  signers: readonly Keypair[]
) {
  if (signers.length === 0) {
    throw new Error("At least one signer is required for a V1 transaction");
  }
  const kitSigners = await Promise.all(
    signers.map((signer) => createKeyPairSignerFromBytes(signer.secretKey))
  );
  return signTransactionMessageWithSigners(
    addSignersToTransactionMessage(kitSigners, message)
  );
}

/**
 * Signs and submits a native V1 message built from web3.js instructions.
 * Callers opt in through the CLI flag because cluster support is required.
 */
export async function sendAndConfirmV1Transaction(
  connection: Connection,
  instructions: readonly TransactionInstruction[],
  signers: readonly Keypair[],
  options: V1TransactionOptions
): Promise<string> {
  if (signers.length === 0)
    throw new Error("At least one signer is required for a V1 transaction");

  const { blockhash: recentBlockhash, lastValidBlockHeight } =
    await connection.getLatestBlockhash("confirmed");
  const message = buildV1TransactionMessage(
    recentBlockhash,
    lastValidBlockHeight,
    signers[0],
    instructions,
    options
  );
  const signedTransaction = await signV1Transaction(message, signers);
  const signature = await connection.sendRawTransaction(
    Buffer.from(getBase64EncodedWireTransaction(signedTransaction), "base64")
  );
  const confirmation = await connection.confirmTransaction(
    { signature, blockhash: recentBlockhash, lastValidBlockHeight },
    "confirmed"
  );
  if (confirmation.value.err !== null) {
    throw new Error(`V1 transaction ${signature} failed confirmation`);
  }
  return signature;
}
