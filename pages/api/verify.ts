import type { NextApiRequest, NextApiResponse } from 'next';
import {
  Connection,
  PublicKey,
  Transaction,
  SystemProgram,
  LAMPORTS_PER_SOL,
} from '@solana/web3.js';
import { PumpAgent } from '@pump-fun/agent-payments-sdk';

const getEnv = (name: string): string => {
  const val = process.env[name];
  if (!val) throw new Error(`Missing env var: ${name}`);
  return val;
};

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  if (req.method !== 'POST')
    return res.status(405).end(`Method ${req.method} Not Allowed`);

  const {
    userWallet,
    amount,
    memo,
    startTime,
    endTime,
  } = req.body as {
    userWallet?: string;
    amount?: string;
    memo?: string;
    startTime?: string;
    endTime?: string;
  };

  if (![userWallet, amount, memo, startTime, endTime].every(Boolean)) {
    return res
      .status(400)
      .json({ error: 'Missing one of: userWallet, amount, memo, startTime, endTime' });
  }

  try {
    const agentMint = new PublicKey(getEnv('AGENT_TOKEN_MINT_ADDRESS'));
    const currencyMint = new PublicKey(getEnv('CURRENCY_MINT'));
    const rpcUrl = getEnv('SOLANA_RPC_URL');
    const agentAddress = new PublicKey(getEnv('SOLANA_ADDRESS')); // agent's wallet address
    const treasuryAddress = new PublicKey(getEnv('TREASURY_ADDRESS'));

    const connection = new Connection(rpcUrl);
    const agent = new PumpAgent(agentMint, 'mainnet', connection);

    const paid = await agent.validateInvoicePayment({
      user: new PublicKey(userWallet),
      currencyMint,
      amount: Number(amount), // lamports as number
      memo: Number(memo),
      startTime: Number(startTime),
      endTime: Number(endTime),
    });

    if (!paid) {
      return res.status(200).json({ paid: false });
    }

    // Payment confirmed
    const lamportsBig = BigInt(amount);
    const buybackPercent = BigInt(getEnv('BUYBACK_PERCENT') || '80');
    const buybackLamports = (lamportsBig * buybackPercent) / BigInt(100);
    const reserveLamports = lamportsBig - buybackLamports;

    // Build transfer transaction for reserve to treasury (from agent's wallet)
    // Note: This transaction is unsigned. The agent must sign it with its keypair.
    const { blockhash } = await connection.getLatestBlockhash('confirmed');
    const transferTx = new Transaction();
    transferTx.recentBlockhash = blockhash;
    transferTx.feePayer = agentAddress; // agent pays fee for this transfer
    transferTx.add(
      SystemProgram.transfer({
        fromPubkey: agentAddress,
        toPubkey: treasuryAddress,
        lamports: reserveLamports.toNumber(), // must fit in number (<= 2^53-1). reserveLamports is at most 0.05 SOL = 5,000,000 lamports, safe.
      })
    );

    const serializedTransferTx = transferTx
      .serialize({ requireAllSignatures: false })
      .toString('base64');

    res.status(200).json({
      paid: true,
      buybackLamports: buybackLamports.toString(),
      reserveLamports: reserveLamports.toString(),
      buybackSOL: (Number(buybackLamports) / LAMPORTS_PER_SOL).toFixed(9),
      reserveSOL: (Number(reserveLamports) / LAMPORTS_PER_SOL).toFixed(9),
      // Unsigned transaction for sending reserve to treasury (agent must sign)
      reserveTransferTx: serializedTransferTx,
      // Agent's wallet address (for reference)
      agentAddress: agentAddress.toBase58(),
      treasuryAddress: treasuryAddress.toBase58(),
    });
  } catch (err: any) {
    console.error('Verify endpoint error:', err);
    res.status(500).json({ error: err?.message ?? 'Internal error' });
  }
}
