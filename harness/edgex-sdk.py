"""Narrow stdin bridge to the official edgeX V2 signing SDK."""
import asyncio
import json
import sys
from edgex_sdk.client import Client
from edgex_sdk.order.types import CreateOrderParams, GetActiveOrderParams

async def main():
    request = json.load(sys.stdin)
    v, action, args = request["config"], request["action"], request["args"]
    async with Client(base_url="https://edgex-prod-v2.edgex.exchange", account_id=int(v["accountId"]),
                      api_key=v["apiKey"], api_passphrase=v["password"], api_secret=v["secret"],
                      trading_private_key=v["tradingPrivateKey"], timeout=6) as client:
        if action == "settings":
            reply = await client.account.get_account_by_id()
        elif action == "balance":
            reply = await client.get_account_asset()
        elif action == "positions":
            reply = await client.get_account_positions()
        elif action == "open":
            reply = await client.get_active_orders(GetActiveOrderParams(size="1"))
        elif action == "receipt":
            reply = await client.order.get_orders_by_id([args["id"]])
        elif action == "submit":
            reply = await client.create_order(CreateOrderParams(type="LIMIT", time_in_force="IMMEDIATE_OR_CANCEL", **args))
        else:
            raise ValueError("Unknown operation")
        if reply.get("code") != "SUCCESS":
            raise ValueError("Exchange rejected operation")
        print(json.dumps(reply["data"]))

if __name__ == "__main__":
    try:
        asyncio.run(main())
    except Exception:
        sys.exit("edgeX operation did not return a confirmed response")
