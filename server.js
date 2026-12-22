require("dotenv").config();
const express = require("express");

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3000;
const RAW_COOKIE = (
    process.env.ROBLOSECURITY ||
    process.env.Roblosecurity ||
    process.env.ROBLOX_COOKIE ||
    ""
).trim();

// Remove prefixo ".ROBLOSECURITY=" caso tenha sido colado junto no Render
const ROBLOX_COOKIE = RAW_COOKIE.replace(/^\.ROBLOSECURITY=/i, "").trim();

let cachedCsrfToken = "";

function getPublicHeaders(extra = {}) {
    return {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        "Accept": "application/json",
        ...extra,
    };
}

function getAuthHeaders(extra = {}) {
    const headers = getPublicHeaders(extra);
    if (ROBLOX_COOKIE) {
        headers["Cookie"] = `.ROBLOSECURITY=${ROBLOX_COOKIE}`;
    }
    if (cachedCsrfToken) {
        headers["x-csrf-token"] = cachedCsrfToken;
    }
    return headers;
}

async function fetchRobloxAuth(url, options = {}) {
    const opts = {
        ...options,
        headers: getAuthHeaders(options.headers || {}),
    };

    let response = await fetch(url, opts);

    if (response.status === 403) {
        const newToken = response.headers.get("x-csrf-token");
        if (newToken) {
            cachedCsrfToken = newToken;
            opts.headers = getAuthHeaders(options.headers || {});
            response = await fetch(url, opts);
        }
    }

    return response;
}

// ============================================================
// 0. STATUS REAL DO COOKIE -> GET /
// ============================================================
app.get("/", async (req, res) => {
    const hasCookie = ROBLOX_COOKIE.length > 0;
    if (!hasCookie) {
        return res.json({ ok: true, hasCookie: false, cookieValid: false, authStatus: 0 });
    }

    try {
        const authRes = await fetchRobloxAuth("https://users.roblox.com/v1/users/authenticated", {
            method: "GET",
        });
        let username = null;
        if (authRes.ok) {
            const authData = await authRes.json();
            username = authData.name || null;
        }
        return res.json({
            ok: true,
            hasCookie: true,
            cookieValid: authRes.ok,
            authStatus: authRes.status,
            username,
        });
    } catch (err) {
        return res.json({ ok: false, hasCookie: true, cookieValid: false, error: err.message });
    }
});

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

        const response = await fetchRobloxAuth("https://presence.roblox.com/v1/presence/users", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userIds }),
        });

        if (!response.ok) {
            return res.status(response.status).json({
                error: response.status === 401
                    ? "Cookie inválido ou expirado na Roblox (401)"
                    : `Erro na Presence API (${response.status})`,
            });
        }

        const data = await response.json();

        const userPresences = (data.userPresences || []).map((p) => ({
            UserId: p.userId,
            UserPresenceType: p.userPresenceType ?? 0,
            PlaceId: p.placeId || 0,
            RootPlaceId: p.rootPlaceId || 0,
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
        const response = await fetch(url, { headers: getPublicHeaders() });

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

        const url = `https://games.roblox.com/v1/games/${placeId}/servers/Public?sortOrder=Desc&limit=100${cursor}`;
        let response = await fetch(url, { headers: getPublicHeaders() });

        if ((response.status === 401 || response.status === 403) && ROBLOX_COOKIE) {
            response = await fetchRobloxAuth(url, { method: "GET" });
        }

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
            headers: getPublicHeaders({ "Content-Type": "application/json" }),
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
    console.log(`Proxy rodando na porta ${PORT}. Cookie carregado: ${ROBLOX_COOKIE.length > 0}`);
});