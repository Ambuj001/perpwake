import {
  createPublicClient,
  createWalletClient,
  custom,
  encodeFunctionData,
  parseAbi,
  keccak256,
  encodePacked,
  concatHex,
  padHex,
  toHex,
  getCreate2Address,
  zeroAddress,
  parseEther,
  formatEther,
  isAddressEqual,
} from "viem";
import { sepolia } from "viem/chains";
// Official Safe v1.4.1 Sepolia singleton, proxy factory and fallback handler.
const impl = "0x41675C099F32341bf84BFc5382aF534df5C7461a",
  factory = "0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67",
  handler = "0xfd0732Dc9E303f09fCEf3a7388Ad10A83459Ec99";
const safe = parseAbi([
  "function setup(address[],uint256,address,bytes,address,address,uint256,address)",
  "function getOwners() view returns(address[])",
  "function getThreshold() view returns(uint256)",
  "function execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes) returns(bool)",
]);
const factories = parseAbi([
  "function proxyCreationCode() view returns(bytes)",
  "function createProxyWithNonce(address,bytes,uint256) returns(address)",
]);
const nonce = (slot) =>
  BigInt(
    keccak256(
      encodePacked(["string", "uint256"], ["PerpWake.agent.v1", BigInt(slot)]),
    ),
  );
export function bank({ address: owner, provider }) {
  const transport = custom(provider),
    pub = createPublicClient({ chain: sepolia, transport }),
    wallet = createWalletClient({ account: owner, chain: sepolia, transport });
  const setup = encodeFunctionData({
    abi: safe,
    functionName: "setup",
    args: [
      [owner],
      1n,
      zeroAddress,
      "0x",
      handler,
      zeroAddress,
      0n,
      zeroAddress,
    ],
  });
  async function ensure() {
    if (
      (await pub.getChainId()) !== sepolia.id ||
      !isAddressEqual((await wallet.getAddresses())[0], owner)
    )
      throw Error("Reconnect your owner wallet on Sepolia.");
  }
  async function info(slot) {
    await ensure();
    const bytecode = await pub.readContract({
      address: factory,
      abi: factories,
      functionName: "proxyCreationCode",
    });
    const salt = keccak256(
      encodePacked(["bytes32", "uint256"], [keccak256(setup), nonce(slot)]),
    );
    const address = getCreate2Address({
      from: factory,
      salt,
      bytecode: concatHex([bytecode, padHex(impl, { size: 32 })]),
    });
    const [code, balance] = await Promise.all([
      pub.getCode({ address }),
      pub.getBalance({ address }),
    ]);
    if (code) {
      const [owners, n] = await Promise.all(
        ["getOwners", "getThreshold"].map((functionName) =>
          pub.readContract({ address, abi: safe, functionName }),
        ),
      );
      if (owners.length !== 1 || !isAddressEqual(owners[0], owner) || n !== 1n)
        throw Error("Safe ownership has changed.");
    }
    return { address, deployed: !!code, balance, eth: formatEther(balance) };
  }
  async function submit(request) {
    await ensure();
    const { request: tx, result } = await pub.simulateContract({
      ...request,
      account: owner,
    });
    if (result === false) throw Error("Transfer simulation failed.");
    return confirm(await wallet.writeContract(tx));
  }
  async function confirm(hash) {
    const r = await pub.waitForTransactionReceipt({ hash, timeout: 90000 });
    if (r.status !== "success") throw Error("Transaction reverted.");
    return hash;
  }
  async function deploy(slot) {
    if ((await info(slot)).deployed) throw Error("Safe already deployed.");
    return submit({
      address: factory,
      abi: factories,
      functionName: "createProxyWithNonce",
      args: [impl, setup, nonce(slot)],
    });
  }
  async function move(from, to, amount) {
    if (!/^\d*(?:\.\d{1,18})?$/.test(amount))
      throw Error("Enter an amount in test ETH with up to 18 decimals.");
    const value = parseEther(amount || "0");
    if (value <= 0n) throw Error("Enter a positive amount of test ETH.");
    const dest =
      to === null ? { address: owner, deployed: true } : await info(to);
    if (!dest.deployed) throw Error("Create the receiving Safe first.");
    if (from === null) {
      await ensure();
      return confirm(await wallet.sendTransaction({ to: dest.address, value }));
    }
    const src = await info(from);
    if (!src.deployed || value > src.balance)
      throw Error("Insufficient Safe balance.");
    // Safe prevalidated owner signature. The owner submits the transaction personally.
    const signature = concatHex([
      padHex(owner, { size: 32 }),
      padHex("0x00", { size: 32 }),
      toHex(1, { size: 1 }),
    ]);
    return submit({
      address: src.address,
      abi: safe,
      functionName: "execTransaction",
      args: [
        dest.address,
        value,
        "0x",
        0,
        0n,
        0n,
        0n,
        zeroAddress,
        zeroAddress,
        signature,
      ],
    });
  }
  return { info, deploy, move };
}
