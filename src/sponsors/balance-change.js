import { erc20Abi, isAddress, numberToHex } from 'viem';
import { pathToFileURL } from 'node:url';
import { accountIdPattern, hederaReader, mirror, sauce, whbar } from './hedera.js';
import { inspectReceipt } from './receipt.js';

async function mirrorAccount(payer) {
  const response=await fetch(mirror+'/accounts/'+payer,{signal:AbortSignal.timeout(10000)});
  if (!response.ok) throw new Error('ACCOUNT_LOOKUP_FAILED');
  return response.json();
}

export async function blockBalanceChange(receipt, client=hederaReader(), readAccount=mirrorAccount) {
  const {blockNumber, blockHash, caller}=receipt;
  if (!Number.isSafeInteger(blockNumber) || blockNumber<1 || !/^0x[0-9a-f]{64}(?:[0-9a-f]{32})?$/i.test(blockHash??'') ||
      !isAddress(caller??'') || await client.getChainId()!==296) throw new Error('UNEXPECTED_BLOCK_OR_CALLER');
  // Mirror reports the 48-byte native hash. The EVM relay exposes its first 32 bytes.
  const relayHash=blockHash.slice(0,66).toLowerCase();
  const payer=receipt.transactionId?.split('-')[0];
  if (!accountIdPattern.test(payer)) throw new Error('PAYER_MISMATCH');
  const account=await readAccount(payer);
  const longZero=numberToHex(BigInt(payer.split('.')[2]),{size:20});
  if (account.account!==payer || !isAddress(account.evm_address??'') ||
      ![longZero,account.evm_address.toLowerCase()].includes(caller.toLowerCase())) throw new Error('PAYER_MISMATCH');
  const address=account.evm_address;
  const number=BigInt(blockNumber);
  const [beforeBlock,afterBlock]=await Promise.all([number-1n,number].map(blockNumber=>client.getBlock({blockNumber})));
  if (afterBlock.hash!==relayHash || beforeBlock.hash!==afterBlock.parentHash ||
      beforeBlock.number!==number-1n || afterBlock.number!==number) throw new Error('MIRROR_RPC_BLOCK_MISMATCH');
  // Verify the pinned hashes again after the reads so a changed head cannot mix snapshots.
  async function balances(blockNumber) {
    const [wei,wrapped,token]=await Promise.all([client.getBalance({address,blockNumber}),
      ...[whbar,sauce].map(token=>client.readContract({address:token,abi:erc20Abi,functionName:'balanceOf',args:[address],blockNumber}))]);
    if (wei%10000000000n!==0n) throw new Error('UNEXPECTED_NATIVE_UNITS');
    return {nativeTinybar:wei/10000000000n,wrappedTinybar:wrapped,sauceAtomic:token};
  }
  const [before,after]=await Promise.all([balances(number-1n),balances(number)]);
  if ((await client.getBlock({blockNumber:number})).hash!==relayHash) throw new Error('MIRROR_RPC_BLOCK_MISMATCH');
  const changes=Object.fromEntries(Object.keys(before).map(asset=>[asset,{
    before:String(before[asset]),after:String(after[asset]),change:String(after[asset]-before[asset]),
  }]));
  return {status:'BLOCK_BALANCES_READ',scope:'RPC_BALANCES_AT_BLOCK_TAGS',network:'hedera-testnet',caller,accountId:payer,accountEvmAddress:address,
    blockNumber,blockHash,relayHash,previousBlockHash:beforeBlock.hash,changes};
}

if (import.meta.url===pathToFileURL(process.argv[1]??'').href) {
  try {
    if (process.argv.length!==3) throw new Error('Usage: agent:balances <consensus-timestamp>');
    const receipt=await inspectReceipt(process.argv[2]);
    console.log(JSON.stringify({receipt,balances:await blockBalanceChange(receipt)},null,2));
  } catch(error) {
    console.error(/^[A-Z_]+$/.test(error.message)||error.message.startsWith('Usage:')?error.message:'Historical balance reads unavailable from the configured testnet RPC.');
    process.exitCode=1;
  }
}
