require("dotenv").config();
const express = require("express");

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3000;
const ROBLOX_COOKIE = process.env.ROBLOSECURITY || "";

// Cabeçalhos padrão para falar com a API da Roblox
function getRobloxHeaders(extra = {}) {
    const headers = {
        "User-Agent": "Roblox/WinInet",
        "Accept": "application/json",
        ...extra,
    };
    if (ROBLOX_COOKIE) {
        headers["Cookie"] = `.ROBLOSECURITY=${ROBLOX_COOKIE}`;
    }
    return headers;
}

// ============================================================
// 1. PRESENCE API -> GET /presence?userIds=123,456
// ============================================================
app.get("/presence", async (req, res) => {
    try {
        const rawIds = req.query.userIds;
        if (!rawIds) {
            return res.json({ userPresences: [] });
        }

        const userIds = String(rawIds)
            .split(",")
            .map((id) => Number(id.trim()))
            .filter((id) => !Number.isNaN(id) && id > 0);

        if (userIds.length === 0) {
            return res.json({ userPresences: [] });
        }

        const response = await fetch("https://presence.roblox.com/v1/presence/users", {
            method: "POST",
            headers: getRobloxHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({ userIds }),
        });

        if (!response.ok) {
            return res.status(response.status).json({ error: "Erro na Presence API" });
        }

        const data = await response.json();

        // Converte para PascalCase conforme esperado pelo script Lua
        const userPresences = (data.userPresences || []).map((p) => ({
            UserId: p.userId,
            UserPresenceType: p.userPresenceType ?? 0,
            PlaceId: p.placeId || 0,
            GameId: p.gameId || "",
            LastLocation: p.lastLocation || "",
        }));

        res.json({ userPresences });
    } catch (err) {
        console.error("[/presence]", err);
        res.status(500).json({ error: "Erro interno no proxy" });
    }
});

// ============================================================
// 2. THUMBNAIL DO ALVO -> GET /user-thumbnail?userId=123
// ============================================================
app.get("/user-thumbnail", async (req, res) => {
    try {
        const userId = Number(req.query.userId);
        if (!userId) {
            return res.status(400).json({ error: "userId inválido" });
        }

        const url = `https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${userId}&size=150x150&format=Png&isCircular=false`;
        const response = await fetch(url, { headers: getRobloxHeaders() });

        if (!response.ok) {
            return res.status(response.status).json({ error: "Erro ao buscar thumbnail" });
        }

        const json = await response.json();
        const item = json.data && json.data[0];

        if (!item || !item.imageUrl) {
            return res.status(404).json({ error: "Thumbnail indisponível" });
        }

        res.json({ imageUrl: item.imageUrl });
    } catch (err) {
        console.error("[/user-thumbnail]", err);
        res.status(500).json({ error: "Erro interno no proxy" });
    }
});

// ============================================================
// 3. LISTA DE SERVIDORES -> GET /servers?placeId=123&cursor=...
// ============================================================
app.get("/servers", async (req, res) => {
    try {
        const placeId = Number(req.query.placeId);
        const cursor = req.query.cursor ? `&cursor=${encodeURIComponent(req.query.cursor)}` : "";

        if (!placeId) {
            return res.status(400).json({ error: "placeId inválido" });
        }

        const url = `https://games.roblox.com/v1/games/${placeId}/servers/Public?sortOrder=Asc&limit=100${cursor}`;
        const response = await fetch(url, { headers: getRobloxHeaders() });

        if (!response.ok) {
            return res.status(response.status).json({ error: "Erro ao listar servidores" });
        }

        const data = await response.json();
        res.json(data);
    } catch (err) {
        console.error("[/servers]", err);
        res.status(500).json({ error: "Erro interno no proxy" });
    }
});

// ============================================================
// 4. BATCH DE THUMBNAILS -> POST /thumbnails
// ============================================================
app.post("/thumbnails", async (req, res) => {
    try {
        const tokens = Array.isArray(req.body?.tokens) ? req.body.tokens : [];
        if (tokens.length === 0) {
            return res.json({ data: [] });
        }

        const payload = tokens.slice(0, 100).map((token) => ({
            requestId: token,
            token,
            type: "AvatarHeadShot",
            size: "150x150",
            format: "Png",
            isCircular: false,
        }));

        const response = await fetch("https://thumbnails.roblox.com/v1/batch", {
            method: "POST",
            headers: getRobloxHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify(payload),
        });

        if (!response.ok) {
            return res.status(response.status).json({ error: "Erro no batch de thumbnails" });
        }

        const data = await response.json();
        res.json(data);
    } catch (err) {
        console.error("[/thumbnails]", err);
        res.status(500).json({ error: "Erro interno no proxy" });
    }
});

app.listen(PORT, () => {
    console.log(`Proxy rodando na porta ${PORT}. Não vá esquecer de ligar o ngrok!`);
});