import type { NextApiRequest, NextApiResponse } from 'next';
import { Connection, PublicKey, Transaction } from '@solana/web3.js';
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

  const { userWallet } = req.body as { userWallet?: string };
  if (!userWallet) {
    return res.status(400).json({ error: 'Missing userWallet' });
  }

  try {
    const agentMint = new PublicKey(getEnv('AGENT_TOKEN_MINT_ADDRESS'));
    const currencyMint = new PublicKey(getEnv('CURRENCY_MINT'));
    const rpcUrl = getEnv('SOLANA_RPC_URL');
    const priceAmount = BigInt(getEnv('PRICE_AMOUNT'));

    const connection = new Connection(rpcUrl);
    const agent = new PumpAgent(agentMint, 'mainnet', connection);

    const now = Math.floor(Date.now() / 1000);
    const memo = BigInt(Math.floor(Math.random() * 9_000_000_000_000) + 1_000_000_000_000);
    const startTime = now.toString();
    const endTime = (now + 60 * 60 * 24).toString();

    const ixs = await agent.buildAcceptPaymentInstructions({
      user: new PublicKey(userWallet),
      currencyMint,
      amount: priceAmount,
      memo,
      startTime,
      endTime,
    });

    const { blockhash } = await connection.getLatestBlockhash('confirmed');
    const tx = new Transaction();
    tx.recentBlockhash = blockhash;
    tx.feePayer = new PublicKey(userWallet);
    tx.add(...ixs);

    const serializedTx = tx
      .serialize({ requireAllSignatures: false })
      .toString('base64');

    res.status(200).json({
      transaction: serializedTx,
      invoice: {
        amount: priceAmount.toString(),
        memo: memo.toString(),
        startTime,
        endTime,
      },
    });
  } catch (err: any) {
    console.error('Pay endpoint error:', err);
    res.status(500).json({ error: err?.message ?? 'Internal error' });
  }
}
