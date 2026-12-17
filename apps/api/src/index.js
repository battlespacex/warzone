import { createRequire } from "module";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { existsSync } from "fs";
const require = createRequire(import.meta.url);
const domains = require('../../shared/stratops-domains.json');
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const envFileName = process.env.NODE_ENV === "production" ? ".env.production" : ".env.local";
const envPaths = [
    join(__dirname, "..", envFileName),
    join(__dirname, "..", "..", "worker", envFileName),
    join(__dirname, "..", "..", "..", envFileName),
];
for (const envPath of envPaths) {
    if (!existsSync(envPath)) continue;
    require("dotenv").config({
        path: envPath,
        override: false,
    });
}

import http from "http";
import express from "express";
import cors from "cors";
import { attachWs } from "./ws.js";
import { eventsRouter } from "./routes.events.js";
import { stratopsRouter } from "./routes.stratops.js";
import { satellitesRouter } from "./routes.satellites.js";
import { navalIntelRouter } from './routes.naval-intel.js';
import { newsletterRouter } from "./routes.newsletter.js";
import { mountAccounts } from "./routes.accounts.js";
import { mountAudienceAdmin } from "./routes.audience-admin.js";
import { mountStratOpsEntry } from "./routes.stratops-entry.js";

const app = express();
const PORT = Number(process.env.PORT || 8080);
const DEFAULT_CORS_ORIGINS = [
    domains.portalOrigin,
    domains.publicOrigin,
    "http://localhost:3000",
    "http://localhost:3001",
    "http://localhost:4173",
    "http://localhost:5173",
    "http://127.0.0.1:3000",
    "http://127.0.0.1:3001",
    "http://127.0.0.1:4173",
    "http://127.0.0.1:5173",
];

function getAllowedCorsOrigins() {
    const configured = String(process.env.CORS_ORIGIN || "")
        .split(",")
        .map((origin) => origin.trim())
        .filter((origin) => origin && origin !== "*");
    return [...new Set([...DEFAULT_CORS_ORIGINS, ...configured])];
}

const allowedCorsOrigins = getAllowedCorsOrigins();
const corsOptions = {
    origin(origin, callback) {
        if (!origin || allowedCorsOrigins.includes(origin)) {
            callback(null, true);
            return;
        }
        callback(new Error(`CORS origin not allowed: ${origin}`));
    },
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Accept", "Authorization", "X-Requested-With"],
    optionsSuccessStatus: 204,
};

app.disable("x-powered-by");
mountStratOpsEntry(app);
mountAudienceAdmin(app);
mountAccounts(app);
app.use("/stratops/newsletter", newsletterRouter());
app.use(cors(corsOptions));
app.options('/naval-intel/*', cors({...corsOptions,credentials:true}));
app.options("*", cors(corsOptions));
app.get("/health", (req, res) => res.json({ ok: true }));
const server = http.createServer(app);
const { broadcast } = attachWs(server);
app.use("/events", eventsRouter({ broadcast }));
app.use("/stratops", stratopsRouter());
app.use("/satellites", satellitesRouter());
app.use('/naval-intel', cors({...corsOptions,credentials:true}), navalIntelRouter());
let noticeRouterPromise=null,noticeService=null,noticesClosed=false;
app.use('/notices',(req,res,next)=>{
    noticeRouterPromise ||= import('./routes.notices.js').then(({noticesRouter,getSharedNoticeService})=>{
        if(noticesClosed)return null;
        noticeService=getSharedNoticeService();return noticesRouter(noticeService);
    }).catch(()=>null);
    return noticeRouterPromise.then(router=>router&&!noticesClosed?router(req,res,next):res.status(503).json({error:'Notice service unavailable'}));
});
server.once("close",()=>{noticesClosed=true;noticeService?.dispose();});
server.listen(PORT, () => {
    console.log(`Warzone API listening on :${PORT}`);
});
