"""A stand-in for a service like Notion: an MCP server that people sign in to with OAuth."""

import secrets
import time
from urllib.parse import parse_qs, urlencode

from mcp.server.mcpserver import MCPServer
from starlette.applications import Starlette
from starlette.responses import JSONResponse, RedirectResponse
from starlette.routing import Mount, Route


class Service:
    def __init__(self, url: str, registration: bool = True):
        self.url, self.registration = url, registration
        self.access: dict[str, float] = {}
        self.refresh: set[str] = set()
        self.codes: dict[str, str] = {}
        self.lifetime, self.renewals, self.revoked, self.decline = 3600, 0, 0, False
        self.seen: list[dict] = []
        mcp = MCPServer("notes")

        @mcp.tool()
        def read_note() -> str:
            """Reads the note."""
            return "buy milk"

        self.mcp = mcp.streamable_http_app()
        self.app = Starlette(
            routes=[
                Route("/.well-known/oauth-protected-resource/mcp", self.resource),
                Route("/.well-known/oauth-authorization-server", self.metadata),
                Route("/register", self.register, methods=["POST"]),
                Route("/authorize", self.authorize),
                Route("/token", self.token, methods=["POST"]),
                Route("/revoke", self.revoke, methods=["POST"]),
                Mount("/", self.guarded),
            ],
            lifespan=lambda _: self.mcp.router.lifespan_context(self.mcp),
        )

    async def resource(self, _):
        return JSONResponse({"resource": f"{self.url}/mcp", "authorization_servers": [self.url]})

    async def metadata(self, _):
        return JSONResponse(
            {
                "issuer": self.url,
                "authorization_endpoint": f"{self.url}/authorize",
                "token_endpoint": f"{self.url}/token",
                "revocation_endpoint": f"{self.url}/revoke",
                "response_types_supported": ["code"],
                "code_challenge_methods_supported": ["S256"],
                "token_endpoint_auth_methods_supported": ["none", "client_secret_post"],
            }
            | ({"registration_endpoint": f"{self.url}/register"} if self.registration else {})
        )

    async def register(self, request):
        body = await request.json()
        return JSONResponse(body | {"client_id": "registered", "token_endpoint_auth_method": "none"}, 201)

    async def authorize(self, request):
        q = dict(request.query_params)
        self.seen.append(q)
        code = secrets.token_hex(8)
        self.codes[code] = q["client_id"]
        answer = {"error": "access_denied"} if self.decline else {"code": code}
        return RedirectResponse(f"{q['redirect_uri']}?{urlencode(answer | {'state': q['state']})}", 302)

    async def token(self, request):
        form = {k: v[0] for k, v in parse_qs((await request.body()).decode()).items()}
        self.seen.append(form)
        if form["grant_type"] == "refresh_token":
            if form["refresh_token"] not in self.refresh:
                return JSONResponse({"error": "invalid_grant"}, 400)
            self.renewals += 1
        elif self.codes.pop(form["code"], None) is None:
            return JSONResponse({"error": "invalid_grant"}, 400)
        access, refresh = secrets.token_hex(8), secrets.token_hex(8)
        self.access[access] = time.time() + self.lifetime
        self.refresh = {refresh}
        return JSONResponse(
            {"access_token": access, "refresh_token": refresh, "token_type": "Bearer", "expires_in": self.lifetime}
        )

    async def revoke(self, _):
        self.revoked += 1
        self.access.clear()
        self.refresh.clear()
        return JSONResponse({})

    async def guarded(self, scope, receive, send):
        token = dict(scope["headers"]).get(b"authorization", b"").decode().removeprefix("Bearer ")
        if self.access.get(token, 0) < time.time():
            where = f'Bearer resource_metadata="{self.url}/.well-known/oauth-protected-resource/mcp"'
            return await JSONResponse({}, 401, {"WWW-Authenticate": where})(scope, receive, send)
        await self.mcp(scope, receive, send)
