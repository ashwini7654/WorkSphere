"""Start a temporary loopback service and exercise the Express suite against it."""
import os
from pathlib import Path
import secrets
import socket
import subprocess
import threading
import time

import uvicorn

from worksphere.service import create_app


def main():
    api = Path(__file__).resolve().parents[1] / "api"
    secret = secrets.token_hex(48)
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        address = f"http://127.0.0.1:{listener.getsockname()[1]}"
        server = uvicorn.Server(uvicorn.Config(create_app(secret), access_log=False))
        thread = threading.Thread(target=server.run, kwargs={"sockets": [listener]}, daemon=True)
        thread.start()
        try:
            for _ in range(100):
                if server.started:
                    break
                time.sleep(0.05)
            else:
                raise RuntimeError("Local service failed to start")
            env = dict(os.environ, ANALYTICS_SECRET=secret, ANALYTICS_URL=address,
                       RECOMMENDATIONS_URL=address, LIVE_ANALYTICS="true", DISABLE_AI="false")
            subprocess.run(["node", "--env-file-if-exists=.env", "../../node_modules/vitest/vitest.mjs",
                            "run"], env=env, cwd=api, check=True)
        finally:
            server.should_exit = True
            thread.join(timeout=5)


if __name__ == "__main__":
    os.environ.pop("RANKER_URL", None)
    os.environ["DISABLE_AI"] = "false"
    main()
