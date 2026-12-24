#!/usr/bin/env python3
"""Report the certificate served by the local HTTPS relay to Domains Ops."""

import http.client
import json
import os
import socket
import ssl
from pathlib import Path


def main():
    credentials = Path(os.environ["CREDENTIALS_DIRECTORY"])
    token = (credentials / "report-token").read_text().strip()
    context = ssl.create_default_context()
    server_name = os.environ["RELAY_SERVER_NAME"]

    with socket.create_connection(("127.0.0.1", 443), timeout=10) as connection:
        with context.wrap_socket(connection, server_hostname=server_name) as secure:
            certificate = secure.getpeercert()
            expiry = int(ssl.cert_time_to_seconds(certificate["notAfter"]) * 1000)

    gateway = http.client.HTTPSConnection("domains.domains", timeout=15, context=context)
    try:
        gateway.request(
            "POST", "/internal/ops/relay-certificate",
            body=json.dumps({"expiresAt": expiry}),
            headers={"Content-Type": "application/json", "Authorization": f"Bearer {token}"},
        )
        response = gateway.getresponse()
        if response.status != 200:
            raise RuntimeError(f"Certificate report rejected with HTTP {response.status}")
        result = json.loads(response.read(2048))
        if result.get("ok") is not True or result.get("expiresAt") != expiry:
            raise RuntimeError("Domains Ops did not confirm the certificate expiry")
    finally:
        gateway.close()
    print(f"Domains Ops confirmed the live certificate expiry {certificate['notAfter']}")


if __name__ == "__main__":
    main()
