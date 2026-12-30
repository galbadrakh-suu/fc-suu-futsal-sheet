        // STEP 1: Paste the stable Google Apps Script Web app URL here.
        const API_URL = "https://script.google.com/macros/s/AKfycbzoKZHhwPrYVYnFGBwbrAEo0Ih-XJnxKGicoj8nkDwQp2mngsNe1AtkIjtXsYCAWfcv/exec";
        const isAdminPage = document.body.dataset.app === 'admin';
        const LEGACY_ADMIN_HASH = /^#(?:score|admin)(?:\/(?:match\/)?([A-Za-z0-9_-]{1,100}))?$/i;
        const LOCAL_STORAGE_KEY = "fc_suu_sheets_state_v1";
        const SESSION_AUTH_KEY = "fc_suu_sheets_session_v1";
        const CLIENT_SESSION_ID = `sess_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const POLL_INTERVAL = 45000;
        let serverApiVersion = 0;
        let serverMatchStatusVersion = 0;
        let serverAssistVersion = 0;
        let serverGoalTypeVersion = 0;
        let serverClockVersion = 0;
        let serverMatchQuickUpdate = false;
        let serverFtCorrection = false;
        let serverBackfill = false;
        let serverMenuVisibility = false;
        let serverTimerResetVersion = 0;
        let serverMediaVersion = 0;
        let timeAnchor = null;
        function apiConfigured() {
            return /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(API_URL);
        }
        async function apiRequest(action = "read", fields = {}) {
            if (!apiConfigured()) throw new Error("Set API_URL to the Web app /exec URL in index.html.");
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), ["save","newsSave","newsSaveRich","newsDelete"].includes(action) ? 90000 : 30000);
            try {
                const opts = {method: action === "read" ? "GET" : "POST", redirect: "follow", credentials: "omit", signal: controller.signal};
                if (action !== "read") {
                    opts.headers = {"Content-Type": "text/plain;charset=UTF-8"};
                    opts.body = JSON.stringify({action, token: currentUser?.token || "", ...fields});
                }
                const url = action === "read" ? `${API_URL}?t=${Date.now()}` : API_URL;
                const r = await fetch(url, opts);
                if (!r.ok) throw new Error(`HTTP ${r.status}`);
                let body;
                try { body = await r.json(); }
                catch (_) { throw new Error("JSON хариу ирсэнгүй. Deploy → Manage deployments → Who has access: Anyone тохиргоог шалгана уу."); }
                if (!body || typeof body.ok !== "boolean") throw new Error("Invalid API response");
                serverApiVersion = Number(body.apiVersion || 1);
                serverMatchStatusVersion = Number(body.matchStatusVersion || 0);
                serverAssistVersion = Number(body.assistVersion || 0);
                serverGoalTypeVersion = Number(body.goalTypeVersion || 0);
                serverClockVersion = Number(body.matchClockVersion || 0);
                serverMatchQuickUpdate = body.matchQuickUpdateVersion === 1;
                serverFtCorrection = body.ftCorrectionVersion === 1;
                serverBackfill = body.matchBackfillVersion === 1;
                serverMenuVisibility = body.publicMenuVisibilityVersion === 1;
                serverTimerResetVersion = Number(body.matchTimerResetVersion || 0);
                serverMediaVersion = Number(body.mediaVersion || 0);
                if (Number.isSafeInteger(body.serverTime) && (!timeAnchor || body.serverTime >= timeAnchor.value)) {
                    timeAnchor = {value:body.serverTime,local:performance.now()};
                }
                if (body.auditGap) showToast("Үйлдлийн түүхэнд бүртгэхэд алдаа гарлаа.", "warning");
                return body;
            } catch (err) {
                if (err.name === "AbortError") throw new Error("Серверийн хариу удааширлаа. Дахин оролдоно уу.");
                if (err instanceof TypeError) throw new Error("Google Sheets API руу холбогдсонгүй. Deployment, Anyone эрх эсвэл интернэт холболтыг шалгана уу.");
                throw err;
            } finally { clearTimeout(timeout); }
        }
        function requireOk(result) {
            if (!result.ok) throw new Error(result.error || "Request failed");
            return result;
        }

        // 2. DEFAULT TEAMS (Идэр & Шийлэг separated), HASHED AUTH, PRIZES, SETTINGS & SCHEDULE
        const DEFAULT_TEAMS = [
            { id: "t1", emoji: "⚫", name: "Ид Шид", captain: "-" },
            { id: "t2", emoji: "⚪", name: "White Wolves", captain: "-" },
            { id: "t3", emoji: "🔵", name: "CEO", captain: "-" },
            { id: "t4", emoji: "🔴", name: "Red Devils", captain: "-" }
        ];

        const DEFAULT_PLAYERS = []; // Player names are loaded from Google Sheets.

        const DEFAULT_PRIZES = {
            teamFeeTotal: 600000,
            companySupport: 500000,
            championPrize: 1000000,
            topScorerPrize: 100000
        };

        const PUBLIC_NAV = [
            {id:"schedule",icon:"⚽",key:"navMain_schedule",label:"Хуваарь"},
            {id:"teams",icon:"👥",key:"navMain_teams",label:"Баг & Тоглогчид"},
            {id:"scorers",icon:"🎯",key:"navMain_scorers",label:"Мэргэн буучид"},
            {id:"stats",icon:"📊",key:"navMain_stats",label:"Статистик"},
            {id:"media",icon:"▶",key:"navMain_media",label:"LIVE & Бичлэг"},
            {id:"news",icon:"📰",key:"navMain_news",label:"Мэдээ"}
        ];
        const MENU_VISIBILITY = 'publicMenuVisibility';
        const DEFAULT_MENU_VISIBILITY = Object.fromEntries(PUBLIC_NAV.map(({id})=>[id,true]));

        function readMenuVisibility(value) {
            try {
                const choices = JSON.parse(value);
                if (choices && Object.keys(choices).length === PUBLIC_NAV.length &&
                    PUBLIC_NAV.every(({id}) => typeof choices[id] === 'boolean') &&
                    Object.values(choices).includes(true)) return choices;
            } catch (_) { /* fall back to all six entries */ }
            return DEFAULT_MENU_VISIBILITY;
        }

        function publicNavLabel(settings, item) {
            const label = navLabel(settings,item);
            return item.id === 'schedule' && label === 'Хуваарь' ? 'Хуваарь & Хүснэгт' : label;
        }

        const PUBLIC_SUB_NAV = [
            {id:"standings",icon:"📋",key:"navMain_standings",label:"Байрын хүснэгт"},
            {id:"guidelines",icon:"📄",key:"navMain_guidelines",label:"Удирдамж"}
        ];
        const ADMIN_NAV = [
            {id:"dashboard",icon:"⌂",key:"",label:"Dashboard"},
            {id:"match",icon:"⚽",key:"navAdmin_match",label:"Тоглолт & Гоол"},
            {id:"schedule",icon:"📅",key:"navAdmin_schedule",label:"Хуваарь"},
            {id:"roster",icon:"👥",key:"navAdmin_roster",label:"Баг & Тоглогчид"},
            {id:"captain",icon:"👥",key:"",label:"Миний баг"},
            {id:"news",icon:"📰",key:"navAdmin_news",label:"Мэдээ"},
            {id:"media",icon:"▶",key:"navAdmin_media",label:"LIVE & Бичлэг"},
            {id:"guidelines",icon:"📄",key:"",label:"Удирдамж"},
            {id:"traffic",icon:"📈",key:"",label:"Хандалтын статистик"},
            {id:"texts",icon:"📝",key:"navAdmin_texts",label:"Вебийн тохиргоо"},
            {id:"admins",icon:"👥",key:"",label:"Админууд"}
        ];
        const NAV_DEFAULTS = Object.fromEntries([...PUBLIC_NAV,...PUBLIC_SUB_NAV,...ADMIN_NAV]
            .filter(it=>it.key).map(it=>[it.key,it.label]));
        const NAV_KEYS = new Set(Object.keys(NAV_DEFAULTS));
        function navLabel(settings,it) {
            const label=String(settings?.[it.key]??'').trim().slice(0,40);
            const legacy={navAdmin_schedule:'Хуваарь & Тойрог',navAdmin_media:'LIVE удирдлага',
                navAdmin_news:'Мэдээ удирдах',navAdmin_texts:'Веб текст & Шагнал'};
            return label && label!==legacy[it.key] ? label : it.label;
        }
        const DEFAULT_SETTINGS = {
            ...NAV_DEFAULTS,
            navMain_home: "Нүүр",
            navAdmin_system: "Эрх & Архив",
            navMain_calendar: "Календарь",
            rosterCorrection20261204: "",
            leagueTitle: "FC SUU FUTSAL LEAGUE",
            seasonBadge: "2026 он",
            leagueSubtitle: "Компанийн дотоод футзалын лиг",
            scheduleTitle: "Тоглолтын хуваарь & Үр дүн",
            scheduleSubtitle: "Пүрэв гараг бүр • 3 баг ирж тойргоор тоглоно, 1 баг өнжинө",
            standingsTitle: "Байрын хүснэгт",
            standingsSubtitle: "Тойргийн нийлбэр дүнгээр 1-р байрын баг шууд аварга болно (Play-off байхгүй)",
            tieBreakerTitle: "Оноо тэнцсэн үеийн эрэмбэ (FIFA футзалын стандарт)",
            tieBreakerText: "1) Нийт оноо (ОНОО) → 2) Гоолын зөрүү (ГЗ) → 3) Оруулсан гоол (ОГ) → 4) Оноо тэнцсэн багуудын хоорондын тоглолтын үр дүн (Оноо, ГЗ, ОГ) → 5) Fair Play карт (Шар -1, Улаан -3). Тоглолт 3:0-ээр эрт дуусахгүй, цагаа дуусгаж тоглоно.",
            prizeSecTitle: "Шагналын сан & Тэмцээний төсөв",
            prizeSecSubtitle: "FC SUU FUTSAL LEAGUE 2026 оны нийт шагналын сан ба хуваарилалт",
            teamFeeNote: "4 баг × 150,000₮ оролцооны хураамж",
            companySupportNote: "Компанийн зүгээс дэмжсэн төсөв",
            totalPoolNote: "Аварга баг + Мэргэн буучийн шагнал",
            teamsSubtitle: "Баг бүрийн бүрэлдэхүүн, өнжих тойрог болон тоглолтын хуваарь",
            footerText: "© 2026 он · Сүү ХК-ийн сонирхлын клуб"
        };

        function formatISOToMongolianDate(isoStr) {
            const parts = String(isoStr || "").split("-").map(Number);
            if (parts.length !== 3 || parts.some(n => !Number.isFinite(n))) return "";
            const [y, m, d] = parts;
            const dt = new Date(y, m - 1, d);
            if (Number.isNaN(dt.getTime())) return "";
            const dayNames = ["Ням", "Даваа", "Мягмар", "Лхагва", "Пүрэв", "Баасан", "Бямба"];
            return `${dayNames[dt.getDay()]}, ${m}-р сарын ${d}`;
        }

        function createDefaultRoundsAndMatches() {
            const schedulePlan = [
                { round: 1, dateISO: "2026-12-03", dateLabel: "Пүрэв, 12-р сарын 3", attending: ["t1", "t2", "t3"], resting: "t4", games: [["t1", "t2", "18:00"], ["t2", "t3", "18:30"], ["t1", "t3", "19:00"]] },
                { round: 2, dateISO: "2026-12-10", dateLabel: "Пүрэв, 12-р сарын 10", attending: ["t1", "t2", "t4"], resting: "t3", games: [["t2", "t4", "18:00"], ["t1", "t4", "18:30"], ["t1", "t2", "19:00"]] },
                { round: 3, dateISO: "2026-12-17", dateLabel: "Пүрэв, 12-р сарын 17", attending: ["t1", "t3", "t4"], resting: "t2", games: [["t1", "t3", "18:00"], ["t1", "t4", "18:30"], ["t3", "t4", "19:00"]] },
                { round: 4, dateISO: "2026-12-24", dateLabel: "Пүрэв, 12-р сарын 24", attending: ["t2", "t3", "t4"], resting: "t1", games: [["t2", "t4", "18:00"], ["t2", "t3", "18:30"], ["t3", "t4", "19:00"]] },
                { round: 5, dateISO: "2026-12-31", dateLabel: "Пүрэв, 12-р сарын 31", attending: ["t1", "t2", "t3"], resting: "t4", games: [["t1", "t3", "18:00"], ["t1", "t2", "18:30"], ["t2", "t3", "19:00"]] },
                { round: 6, dateISO: "2027-01-07", dateLabel: "Пүрэв, 1-р сарын 7", attending: ["t1", "t2", "t4"], resting: "t3", games: [["t1", "t4", "18:00"], ["t2", "t4", "18:30"], ["t1", "t2", "19:00"]] },
                { round: 7, dateISO: "2027-01-14", dateLabel: "Пүрэв, 1-р сарын 14", attending: ["t1", "t3", "t4"], resting: "t2", games: [["t3", "t4", "18:00"], ["t1", "t3", "18:30"], ["t1", "t4", "19:00"]] },
                { round: 8, dateISO: "2027-01-21", dateLabel: "Пүрэв, 1-р сарын 21", attending: ["t2", "t3", "t4"], resting: "t1", games: [["t3", "t4", "18:00"], ["t2", "t4", "18:30"], ["t2", "t3", "19:00"]] }
            ];
            // Fresh installations use 12 rounds; existing server data is never replaced.
            for (let i=0;i<4;i++) {
                const src=schedulePlan[4+i];
                const dateISO=addDaysISO(schedulePlan[7].dateISO,7*(i+1));
                schedulePlan.push({...src, round:9+i, dateISO, dateLabel:formatISOToMongolianDate(dateISO), games:src.games.map(g=>[g[0],g[1],g[2]])});
            }

            const rounds = schedulePlan.map(item => ({
                round: item.round,
                title: `${item.round}-р тойрог`,
                dateISO: item.dateISO,
                dateLabel: item.dateLabel,
                attending: [...item.attending],
                resting: item.resting
            }));

            const matches = [];
            schedulePlan.forEach(item => {
                item.games.forEach((g, idx) => {
                    matches.push({
                        id: `r${item.round}_m${idx + 1}`,
                        round: item.round,
                        homeTeamId: g[0],
                        awayTeamId: g[1],
                        time: g[2],
                        status: "upcoming",
                        homeScore: 0,
                        awayScore: 0,
                        goals: [],
                        cards: []
                    });
                });
            });

            return { rounds, matches };
        }

        function buildInitialState() {
            const { rounds, matches } = createDefaultRoundsAndMatches();
            return {
                teams: JSON.parse(JSON.stringify(DEFAULT_TEAMS)),
                players: JSON.parse(JSON.stringify(DEFAULT_PLAYERS)),
                rounds,
                matches,
                prizes: { ...DEFAULT_PRIZES },
                settings: { ...DEFAULT_SETTINGS },
                revision: 0,
                updatedAt: 0,
                updatedBy: "system",
                updatedByRole: "system"
            };
        }

        // 3. DATA NORMALIZATION (Dynamic rounds/matches, Unicode regex, legacy split, zero plaintext credentials)
        function toTimestampMs(val) {
            if (!val) return 0;
            if (typeof val === "number" && Number.isFinite(val)) return val;
            if (typeof val === "object" && typeof val.toMillis === "function") return val.toMillis();
            const parsed = Date.parse(String(val));
            return Number.isFinite(parsed) ? parsed : 0;
        }

        function normalizeTeamId(raw) {
            const s = String(raw || "").trim();
            if (s === "t1" || /Ид Шид/i.test(s) || /^Team\s*1$/i.test(s)) return "t1";
            if (s === "t2" || /White Wolves/i.test(s) || /^Team\s*2$/i.test(s)) return "t2";
            if (s === "t3" || /CEO/i.test(s) || /^Team\s*3$/i.test(s)) return "t3";
            if (s === "t4" || /Red Devils/i.test(s) || /^Team\s*4$/i.test(s)) return "t4";
            return "t1";
        }

        function normalizeRole(role) {
            const r = String(role || "").toLowerCase();
            if (r === "superadmin" || r === "super_admin" || r === "admin") return "superadmin";
            return ["scoreadmin","captain","mediaadmin"].includes(r)?r:"";
        }

        function normalizePosition(pos) {
            const p = String(pos || "").trim();
            if (p === "Хаалгач" || p === "Хаалгагч") return "Хаалгач";
            if (p === "Хамгаалагч") return "Хамгаалагч";
            if (p === "Довтлогч") return p;
            return "Тодорхойгүй";
        }

        function preserveEventTime(event) {
            const result={};
            for(const key of ['half','halfElapsedSeconds','elapsedSeconds','recordedAt']) {
                if(Number.isSafeInteger(event[key]))result[key]=event[key];
            }
            return result;
        }

        function normalizeGoalRecord(g, homeTeamId, awayTeamId, idx) {
            const isOwnGoal = Boolean(g.isOwnGoal);
            let creditedTeamId = g.creditedTeamId ? normalizeTeamId(g.creditedTeamId) : null;
            if (!creditedTeamId) {
                const legacyTeam = normalizeTeamId(g.teamId);
                creditedTeamId = isOwnGoal
                    ? (legacyTeam === homeTeamId ? awayTeamId : homeTeamId)
                    : legacyTeam;
            }
            if (creditedTeamId !== homeTeamId && creditedTeamId !== awayTeamId) {
                creditedTeamId = homeTeamId;
            }
            return {
                id: String(g.id || `goal_${Date.now()}_${idx}`),
                creditedTeamId,
                playerId: String(g.playerId || ""),
                ...(!isOwnGoal && (g.assistPlayerId===null || (typeof g.assistPlayerId==='string' && g.assistPlayerId)) ? {assistPlayerId:g.assistPlayerId} : {}),
                isOwnGoal,
                ...(!isOwnGoal && ['normal','penalty','freekick'].includes(g.goalType) ? {goalType:g.goalType} : {}),
                ...preserveEventTime(g)
            };
        }

        function normalizeState(raw) {
            if (!raw || typeof raw !== "object") return buildInitialState();
            const defaults = buildInitialState();

            // Preserve Teams from Sheets if present (Unicode-safe word boundary for Cyrillic color words)
            const teams = DEFAULT_TEAMS.map(defTeam => {
                const existing = Array.isArray(raw.teams)
                    ? raw.teams.find(t => normalizeTeamId(t.id || t.name) === defTeam.id)
                    : null;
                if (!existing) return { ...defTeam };
                const cleanName = String(existing.name ?? defTeam.name).trim() || defTeam.name;
                return { id: defTeam.id, emoji: String(existing.emoji || defTeam.emoji), name: cleanName,
                    captain: String(existing.captain ?? defTeam.captain) };
            });

            // Preserve Players from Sheets + split legacy "Идэр, Шийлэг" into 2 separate players
            let rawPlayersList = [];
            if (Array.isArray(raw.players)) {
                rawPlayersList = raw.players;
            } else if (Array.isArray(raw.teams)) {
                raw.teams.forEach(t => {
                    if (Array.isArray(t.players)) {
                        const tid = normalizeTeamId(t.id || t.name);
                        t.players.forEach(p => rawPlayersList.push({ ...p, teamId: tid }));
                    }
                });
            }

            const basePlayers = rawPlayersList.length > 0 ? rawPlayersList : defaults.players;
            const players = [];
            basePlayers.forEach((p, idx) => {
                const pName = String(p.name || "Тоглогч").trim();
                const pid = String(p.id || `p_${idx + 1}`);
                const tid = normalizeTeamId(p.teamId || p.team);
                const pNum = String(p.number ?? "").replace(/^#/, "").trim() || "-";
                const pPos = normalizePosition(p.position || p.pos);
                const pCap = Boolean(p.isCaptain || p.captain);
                const pLeft = Boolean(p.isLeft);

                if (/^Идэр\s*,\s*Шийлэг$/i.test(pName)) {
                    players.push({ id: pid, teamId: tid, number: pNum, name: "Идэр", position: pPos, isCaptain: pCap, isLeft: pLeft });
                    players.push({ id: `${pid}_2`, teamId: tid, number: "-", name: "Шийлэг", position: pPos, isCaptain: pCap, isLeft: pLeft });
                } else {
                    players.push({
                        id: pid,
                        teamId: tid,
                        number: pNum,
                        name: pName,
                        position: pPos,
                        isCaptain: pCap,
                        isViceCaptain: Boolean(p.isViceCaptain) && !pCap,
                        isLeft: pLeft,
                        legacyRoster: Boolean(p.legacyRoster),
                        job: p.job ? String(p.job) : "",
                        ...(typeof p.department==='string' ? {department:p.department} : {})
                    });
                }
            });

            // Preserve Any Number of Rounds (Dynamic — NOT locked to 8!)
            const rounds = (Array.isArray(raw.rounds) && raw.rounds.length > 0)
                ? raw.rounds.map((r, idx) => {
                    const defR = defaults.rounds[idx] || {};
                    const roundNum = Number(r.round || (idx + 1));
                    const rawResting = String(r.resting ?? defR.resting ?? "").trim();
                    const resting = (!rawResting || rawResting === "NONE") ? "" : normalizeTeamId(rawResting);
                    const attending = resting
                        ? ["t1", "t2", "t3", "t4"].filter(id => id !== resting)
                        : ["t1", "t2", "t3", "t4"];
                    const dateISO = String(r.dateISO ?? defR.dateISO ?? "");
                    const dateLabel = String(r.dateLabel ?? (dateISO ? formatISOToMongolianDate(dateISO) : `${roundNum}-р тойрог`));
                    return {
                        round: roundNum,
                        title: String(r.title || `${roundNum}-р тойрог`),
                        dateISO,
                        dateLabel,
                        attending,
                        resting
                    };
                }).sort((a, b) => a.round - b.round)
                : defaults.rounds;

            // Preserve Any Number of Matches (Dynamic — NOT locked to 24!)
            const matches = (Array.isArray(raw.matches))
                ? raw.matches.map((m, idx) => {
                    const defM = defaults.matches[idx] || {};
                    const homeTeamId = normalizeTeamId(m.homeTeamId || m.home || defM.homeTeamId || "t1");
                    let awayTeamId = normalizeTeamId(m.awayTeamId || m.away || defM.awayTeamId || "t2");
                    if (awayTeamId === homeTeamId) {
                        awayTeamId = ["t1", "t2", "t3", "t4"].find(id => id !== homeTeamId) || "t2";
                    }
                    const goals = Array.isArray(m.goals)
                        ? m.goals.map((g, gIdx) => normalizeGoalRecord(g, homeTeamId, awayTeamId, gIdx))
                        : [];
                    const cards = Array.isArray(m.cards)
                        ? m.cards.map((c, cIdx) => ({
                            id: String(c.id || `card_${Date.now()}_${cIdx}`),
                            teamId: normalizeTeamId(c.teamId),
                            playerId: String(c.playerId || ""),
                            type: c.type === "red" ? "red" : "yellow",
                            ...preserveEventTime(c)
                        }))
                        : [];

                    const status = ["upcoming", "live", "finished", "postponed"].includes(m.status) ? m.status : "upcoming";
                    let homeScore = Number(m.homeScore || 0);
                    let awayScore = Number(m.awayScore || 0);
                    if (status === "upcoming") {
                        homeScore = 0;
                        awayScore = 0;
                    }

                    return {
                        id: String(m.id || defM.id || `m_${Date.now()}_${idx}`),
                        round: Number(m.round || defM.round || 1),
                        homeTeamId,
                        awayTeamId,
                        time: String(m.time ?? defM.time ?? "18:00"),
                        status,
                        homeScore,
                        awayScore,
                        goals,
                        cards,
                        ...(Array.isArray(m.backfill) && {backfill:m.backfill.map(({playerId,goals,assists})=>({playerId,goals,assists}))}),
                        ...(m.clock && {clock:{...m.clock}}),
                        ...(Number.isSafeInteger(m.finishedAt) && {finishedAt:m.finishedAt})
                    };
                })
                : defaults.matches;

            const prizes = {
                teamFeeTotal: Number(raw.prizes?.teamFeeTotal ?? DEFAULT_PRIZES.teamFeeTotal),
                companySupport: Number(raw.prizes?.companySupport ?? DEFAULT_PRIZES.companySupport),
                championPrize: Number(raw.prizes?.championPrize ?? DEFAULT_PRIZES.championPrize),
                topScorerPrize: Number(raw.prizes?.topScorerPrize ?? DEFAULT_PRIZES.topScorerPrize)
            };

            const settings = { ...DEFAULT_SETTINGS };
            if (raw.settings && typeof raw.settings === "object") {
                Object.keys(DEFAULT_SETTINGS).forEach(k => {
                    if (typeof raw.settings[k] === "string") {
                        settings[k] = raw.settings[k];
                    }
                });
            }

            if (typeof raw.settings?.[MENU_VISIBILITY] === 'string') {
                settings[MENU_VISIBILITY] = raw.settings[MENU_VISIBILITY];
            }
            return {
                teams,
                players,
                rounds,
                matches,
                prizes,
                settings,
                revision: Number(raw.revision || 0),
                updatedAt: Math.max(toTimestampMs(raw.serverUpdatedAt), toTimestampMs(raw.updatedAt)),
                updatedBy: String(raw.updatedBy || "system"),
                updatedByRole: String(raw.updatedByRole || "system")
            };
        }

        // 4. RUNTIME VARIABLES
        let appState = (() => {
            try {
                const saved = localStorage.getItem(LOCAL_STORAGE_KEY);
                if (saved) return normalizeState(JSON.parse(saved));
            } catch (_) {}
            return buildInitialState();
        })();

        // A session is verified by Apps Script before showing admin controls.
        let currentUser = null;

        // UI View States
        let activeMainTab = "home";
        let preserveHiddenPublicTab = false;
        let selectedRoundFilter = "ALL"; // Desktop behavior remains unchanged.
        const mobileScheduleMedia = window.matchMedia("(max-width:639px)");
        let mobileRoundFilter = "ALL";
        let selectedTeamScheduleFilter = null;
        let expandedMatchId = null;
        let homeOpenRound;
        let homeOpenResult=null;
        let openScheduleResult;
        let adminOpenRound;
        let activeTableMode = "detailed";

        // Admin Draft States (For 1 Master Save Button + Concurrency Control)
        let adminDraft = null;
        let draftBaseSnapshot = null;
        let draftBaseRevision = 0;
        let latestRawState, draftRawState;
        const management=isAdminPage?import('./admin-management.mjs?v=5.3.9-dev023-audit').then(({adminManagement})=>
            adminManagement(apiRequest,esc,showToast,()=>appState)):null;
        const canManageNews=()=>currentUser?.role==='superadmin'||(currentUser?.roles||[currentUser?.role]).includes('mediaadmin');
        document.getElementById('abMatchPanel')?.addEventListener('toggle',e=>{
            if(e.currentTarget.open&&currentUser?.role==='superadmin')void management?.then(ui=>ui.conflicts());
        });
        let hasUnsavedChanges = false;
        let activeAdminSubTab = "dashboard";
        let goalBuilderTeamId = "t1";
        let goalBuilderOwnGoal = false;
        let goalEdit = null; // edit one recorded goal
        let goalForm = null; // {matchId, playerId, assist, position}; new/edit form state
        let scorerMode = 'goals';
        let lastSyncError = "";
        let conflictArchiveCache = [];
        let editorLockInterval = null;
        let pollBusy = false;
        let syncEpoch = 0;
        let pendingSave = null;
        let lastConflictSignature = "";
        let saving = false;
        let pollTimer = null;
        let synced = false;

        function detectInitialActiveRound(stateObj) {
            const liveMatch = stateObj.matches.find(m => m.status === "live");
            if (liveMatch) return String(liveMatch.round);
            const upcomingMatch = stateObj.matches.find(m => m.status === "upcoming");
            if (upcomingMatch) return String(upcomingMatch.round);
            return stateObj.rounds?.[0] ? String(stateObj.rounds[0].round) : "1";
        }

        // 5. UTILITY FUNCTIONS
        function esc(str) {
            return String(str ?? "")
                .replace(/&/g, "&amp;")
                .replace(/</g, "&lt;")
                .replace(/>/g, "&gt;")
                .replace(/"/g, "&quot;");
        }

        function formatMNT(amount) {
            return `${Number(amount || 0).toLocaleString("en-US")}₮`;
        }

        function getTeamById(teamId, source = appState) {
            return source.teams.find(t => t.id === teamId) || { id: teamId, emoji: "⚽", name: teamId, captain: "-" };
        }

        function getPlayerById(playerId, source = appState) {
            return source.players.find(p => String(p.id) === String(playerId)) || null;
        }

        function syncTeamCaptainFromPlayers(source, teamId) {
            const team = source.teams.find(t => t.id === teamId);
            if (!team) return;
            const caps = source.players.filter(p => p.teamId === teamId && p.isCaptain && !p.isLeft).map(p => p.name);
            team.captain = caps.join(", ");
        }

        function stripMetaForCompare(stateObj) {
            const norm = normalizeState(stateObj);
            return {
                teams: norm.teams,
                players: norm.players,
                rounds: norm.rounds,
                matches: norm.matches,
                prizes: norm.prizes,
                settings: norm.settings
            };
        }

        function isStateEquivalent(a, b) {
            return JSON.stringify(stripMetaForCompare(a)) === JSON.stringify(stripMetaForCompare(b));
        }

        function buildStateDiffSummary(a, b) {
            const ca = stripMetaForCompare(a);
            const cb = stripMetaForCompare(b);
            const diffs = [];
            if (JSON.stringify(ca.teams) !== JSON.stringify(cb.teams)) diffs.push("Багуудын мэдээлэл");
            if (JSON.stringify(ca.players) !== JSON.stringify(cb.players)) diffs.push("Тоглогчдын бүрэлдэхүүн");
            if (JSON.stringify(ca.rounds) !== JSON.stringify(cb.rounds)) diffs.push("Тойргийн хуваарь");
            if (JSON.stringify(ca.prizes) !== JSON.stringify(cb.prizes)) diffs.push("Шагналын сан");
            if (JSON.stringify(ca.settings) !== JSON.stringify(cb.settings)) diffs.push("Вебийн текстүүд");

            const matchMapB = new Map(cb.matches.map(m => [m.id, m]));
            const changedMatches = [];
            ca.matches.forEach(ma => {
                const mb = matchMapB.get(ma.id);
                if (!mb || JSON.stringify(ma) !== JSON.stringify(mb)) {
                    const h = getTeamById(ma.homeTeamId, ca);
                    const aw = getTeamById(ma.awayTeamId, ca);
                    changedMatches.push(`${ma.round}-р тойрог (${h.name} ${ma.homeScore}:${ma.awayScore} ${aw.name})`);
                }
            });
            cb.matches.forEach(mb => {
                if (!ca.matches.some(ma => ma.id === mb.id)) {
                    changedMatches.push(`Устсан/шинэ тоглолт (${mb.id})`);
                }
            });
            if (changedMatches.length > 0) {
                diffs.push(`Тоглолт: ${changedMatches.slice(0, 4).join(", ")}${changedMatches.length > 4 ? " г.м." : ""}`);
            }
            return diffs.length > 0 ? diffs.join(" • ") : "Өгөгдлийн зөрүү";
        }

        function showToast(message, variant = "success") {
            const container = document.getElementById("toastContainer");
            if (!container) return;
            const toast = document.createElement("div");
            const styleClass = variant === "error"
                ? "bg-rose-600 text-white border-rose-400/30"
                : variant === "warning"
                    ? "bg-amber-600 text-white border-amber-400/30"
                    : "bg-emerald-600 text-white border-emerald-400/40";
            toast.className = `pointer-events-auto w-full px-4 py-3 rounded-2xl border shadow-2xl text-xs sm:text-sm font-display font-extrabold text-center transition-all duration-300 ${styleClass}`;
            toast.textContent = message;
            container.appendChild(toast);
            setTimeout(() => {
                toast.style.opacity = "0";
                toast.style.transform = "translateY(8px)";
                setTimeout(() => toast.remove(), 260);
            }, 3200);
        }

        function askConfirmation(title, text, confirmLabel, onAccept, singleButton = false, alternate = null) {
            document.getElementById("confirmDialogTitle").textContent = title;
            document.getElementById("confirmDialogText").textContent = text;
            const cancelBtn = document.getElementById("confirmCancelBtn");
            const acceptBtn = document.getElementById("confirmAcceptBtn");
            const alternateBtn = document.getElementById("confirmAlternateBtn");
            alternateBtn.classList.toggle("hidden", !alternate);
            alternateBtn.textContent = alternate?.label || "";
            acceptBtn.textContent = confirmLabel || "Тийм";

            if (singleButton) {
                cancelBtn.classList.add("hidden");
                acceptBtn.className = "w-full py-2.5 rounded-xl bg-brand-600 hover:bg-brand-500 text-white text-xs font-display font-extrabold";
            } else {
                cancelBtn.classList.remove("hidden");
                acceptBtn.className = "w-1/2 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-display font-extrabold";
            }

            const modal = document.getElementById("confirmDialog");
            modal.classList.remove("hidden");
            modal.classList.add("flex");

            cancelBtn.onclick = () => {
                modal.classList.add("hidden");
                modal.classList.remove("flex");
            };
            alternateBtn.onclick = () => {
                cancelBtn.onclick();
                alternate?.run();
            };
            acceptBtn.onclick = () => {
                modal.classList.add("hidden");
                modal.classList.remove("flex");
                if (typeof onAccept === "function") onAccept();
            };
        }

        function setConnectionIndicator(online, error = "") {
            const badge = document.getElementById("syncStatusBadge");
            const label = document.getElementById("syncStatusLabel");
            const notice = document.getElementById("syncNotice");
            const detail = document.getElementById("syncNoticeText");
            if (!badge || !label) return;
            lastSyncError = online ? "" : error;
            badge.className = `select-none flex items-center gap-1 px-2 py-1 rounded-full text-[10px] sm:text-[11px] font-display font-bold ${online ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/25" : "bg-amber-500/10 text-amber-400 border border-amber-500/25"}`;
            label.textContent = online ? "🟢 Шууд" : "🟡 Офлайн";
            badge.title = online ? "Google Sheets-д холбогдсон. Дахин шалгах бол дарна уу." : "Холболтын алдаа. Дахин холбох бол дарна уу.";
            if (notice && detail) {
                notice.hidden = online || !error;
                detail.textContent = online ? "" : `Google Sheets-тэй холбогдсонгүй. ${error} ${synced || appState.revision ? "Сүүлд баталгаажсан мэдээллийг харуулж байна." : "Одоогоор анхны хуваарь л харагдаж байна."}`;
                document.getElementById("apiCheckLink").href = API_URL;
            }
        }
        async function retrySheetsConnection() {
            if (saving || pollBusy) return;
            document.getElementById("syncStatusLabel").textContent = "🟡 Холбож байна";
            await refreshFromSheets();
            if (!lastSyncError) showToast("Google Sheets холбогдлоо", "success");
        }

        // 6. GOOGLE SHEETS API: server-side authorization and revision checks
        function applyServerState(data, cacheKey = LOCAL_STORAGE_KEY) {
            if (!data || ![data.teams,data.players,data.rounds,data.matches].every(Array.isArray) || !Number.isInteger(data.revision) || data.revision < 1) throw new Error("Мэдээллийн сан бэлэн биш байна. setupLeague ажиллуулна уу.");
            if (synced && data.revision < appState.revision) return false;
            if(isAdminPage)latestRawState=data;
            const savedMenu = appState.settings[MENU_VISIBILITY];
            appState = normalizeState(data);
            if (cacheKey === hybridCacheKey) {
                if (savedMenu === undefined) delete appState.settings[MENU_VISIBILITY];
                else appState.settings[MENU_VISIBILITY] = savedMenu;
            }
            synced = true;
            setConnectionIndicator(true);
            if (selectedRoundFilter !== "ALL" && !appState.rounds.some(r => String(r.round) === selectedRoundFilter)) {
                selectedRoundFilter = "ALL";
            }
            try { localStorage.setItem(cacheKey, JSON.stringify(appState)); } catch (_) { /* server remains authoritative */ }
            renderAllViews();
            return true;
        }
        function resetDraftFromServer(preferredMatchId) {
            cardForm=null;
            adminDraft = JSON.parse(JSON.stringify(appState));
            draftBaseSnapshot = JSON.parse(JSON.stringify(appState));
            draftBaseRevision = appState.revision;
            draftRawState=latestRawState;
            pendingSave = null;
            lastConflictSignature = "";
            goalEdit = null; goalForm=null;
            markDraftDirty(false);
            populateAdminMatchSelectors(preferredMatchId);
            refreshOpenAdminViews();
        }
        let hybridRead;
        let hybridWasUsed = false;
        let publicClockNeedsRead = true, publicClockTime;
        const hybridCacheKey = 'fc_suu_hybrid_public_v1';

        function refreshPublicAuxiliary() {
            if (activeMainTab === 'media') refreshPublicMedia();
            if (['news', 'schedule', 'home'].includes(activeMainTab)) refreshPublicNews();
        }

        function refreshLeagueConnection() {
            if (!isAdminPage && hybridRead?.active) {
                refreshPublicAuxiliary();
                return;
            }
            return refreshFromSheets();
        }

        async function warmProductionLeague() {
            try {
                const {hybridEnvironments} = await import('./hybrid-config.mjs');
                const config = hybridEnvironments.production;
                if (!config.enabled || synced) return;
                const {readProductionLeague} = await import('./hybrid-public.mjs');
                const snapshot = await readProductionLeague(config);
                if (!snapshot || synced || snapshot.revision < appState.revision) return;

                const {teams, players, rounds, prizes, settings} = normalizeState({...appState, ...snapshot.league,
                    settings:{...snapshot.league.settings,[MENU_VISIBILITY]:appState.settings[MENU_VISIBILITY]}});
                const teamIds = new Set(teams.map(team => team.id));
                const roundIds = new Set(rounds.map(round => String(round.round)));
                if (appState.matches.some(match => !teamIds.has(match.homeTeamId) ||
                    !teamIds.has(match.awayTeamId) || !roundIds.has(String(match.round)))) return;

                // Sheets owns matches, clocks, scores, connection status, and the confirmed revision.
                appState = {...appState, teams, players, rounds, prizes, settings};
                document.body.dataset.leagueSource = 'firebase';
                renderAllViews();
            } catch (_) { /* Keep the active Sheets request and its normal retry path. */ }
        }

        async function startPublicRead() {
            if (isAdminPage) return false;
            let loadTimer;
            try {
                const loaded = await Promise.race([
                    import('./hybrid-config.mjs').then(async ({hybridEnvironments}) =>
                        Object.values(hybridEnvironments).some(config => config.enabled) ?
                            {hybridEnvironments, ...await import('./hybrid-public.mjs')} : null),
                    new Promise(resolve => { loadTimer = setTimeout(() => resolve(null), 1500); })
                ]);
                const config = loaded?.selectPublicConfig(loaded.hybridEnvironments, location.hostname);
                if (!loaded || !config) return false;
                const {startPublicFeed, openFirebasePublic} = loaded;
                try {
                    const saved = JSON.parse(localStorage.getItem(hybridCacheKey) || 'null');
                    if (saved && saved.revision >= appState.revision && applyServerState(saved, hybridCacheKey)) {
                        hybridWasUsed = true;
                        document.body.dataset.publicSource = 'stale';
                        setConnectionIndicator(false, 'Firebase-ийн холболтыг шалгаж байна.');
                    }
                } catch (_) { /* cache may be missing or out of date */ }
                hybridRead = startPublicFeed({
                    connect: () => openFirebasePublic(config),
                    apply: data => {
                        hybridWasUsed = true;
                        document.body.dataset.publicSource = 'firebase';
                        serverApiVersion = 2;
                        serverMediaVersion = 1;
                        applyServerState(data, hybridCacheKey);
                        const badge = document.getElementById('syncStatusBadge');
                        if (badge) badge.title = 'Firebase-ийн нийтийн өгөгдөл';
                        refreshPublicAuxiliary();
                    },
                    fallback: () => { void refreshFromSheets(); },
                    revision: () => appState.revision
                });
                window.addEventListener('pagehide', () => hybridRead.close(), {once: true});
                return await hybridRead.initialized;
            } catch (_) { return false; }
            finally { clearTimeout(loadTimer); }
        }

        async function refreshFromSheets() {
            if (pollBusy || saving || timerBusy) return;
            const epoch = syncEpoch;
            pollBusy = true;
            try {
                const r = requireOk(await apiRequest());
                if (saving || timerBusy || epoch !== syncEpoch) return; // Ignore reads started before a write.
                if (Number(r.apiVersion) !== 2) throw new Error("Code.gs V2-г Deploy → Manage deployments → New version хийж нийтэлнэ үү.");
                if (!r.data || !Number.isInteger(r.data.revision) || r.data.revision<1) throw new Error("Мэдээллийн сан хоосон эсвэл бүтэц нь буруу байна. setupLeague ажилласан эсэхийг шалгана уу.");
                const returningToSheets = !isAdminPage && hybridWasUsed && document.body.dataset.publicSource !== 'sheets';
                if (!isAdminPage) {
                    if (hybridWasUsed && r.data.revision < appState.revision) throw new Error('Sheets-ийн revision хоцорсон.');
                    document.body.dataset.publicSource = 'sheets';
                    publicClockNeedsRead = document.hidden || !navigator.onLine || r.data.revision < appState.revision;
                    delete document.body.dataset.leagueSource;
                }
                if (returningToSheets || !synced || Number(r.data.revision) > Number(appState.revision)) {
                    const selected = document.getElementById("admMatchSelect")?.value;
                    applyServerState(r.data);
                    if (adminDraft && !hasUnsavedChanges && !goalForm && !goalEdit && !cardForm) resetDraftFromServer(selected);
                }
                updateEditorLockBanner(r.lock);
                setConnectionIndicator(true);
                if (!isAdminPage) tickPublicMatchClocks();
            } catch (err) {
                if (epoch === syncEpoch && !saving) {
                    if (!isAdminPage) document.body.dataset.publicSource = 'stale';
                    setConnectionIndicator(false, err.message || 'Сервер хариу өгсөнгүй.');
                }
                console.warn("Sheets sync:", err.message);
            } finally {
                pollBusy = false;
                if (!isAdminPage) refreshPublicAuxiliary();
            }
        }
        async function initSheetsConnection() {
            if (!isAdminPage && location.hostname === 'football.suu.mn') {
                void warmProductionLeague();
                await refreshFromSheets();
            } else if (!await startPublicRead()) {
                await refreshFromSheets();
            }
            try {
                const saved = JSON.parse(sessionStorage.getItem(SESSION_AUTH_KEY) || "null");
                if (saved?.token) {
                    const r = requireOk(await apiRequest("session", {token: saved.token}));
                    if(Number(r.apiVersion)!==2) throw new Error("API V2 required");
                    currentUser = {...r.user, token: saved.token};
                    if (r.data) applyServerState(r.data);
                    renderHeaderAuth();
                    if (saved.auditGap) {
                        sessionStorage.setItem(SESSION_AUTH_KEY,JSON.stringify({token:saved.token}));
                        showToast("Нэвтрэлтийг үйлдлийн түүхэнд бүртгэхэд алдаа гарлаа.","warning");
                    }
                }
            } catch (_) { sessionStorage.removeItem(SESSION_AUTH_KEY); }
            checkHashRoute();
            pollTimer = setInterval(() => { if (!document.hidden) refreshLeagueConnection(); }, POLL_INTERVAL + Math.floor(Math.random()*5000));
            document.addEventListener("visibilitychange", () => {
                if (!isAdminPage && document.body.dataset.publicSource === 'sheets') publicClockNeedsRead = true;
                if (!document.hidden) refreshLeagueConnection();
            });
        }
        async function publishEditorLock(active = true) {
            if (!['superadmin','scoreadmin'].includes(currentUser?.role)) return;
            try {
                const r = requireOk(await apiRequest("lock", {sessionId: CLIENT_SESSION_ID, active}));
                updateEditorLockBanner(r.lock);
            } catch (_) {}
        }
        function updateEditorLockBanner(lockData) {
            const banner = document.getElementById("adminLockBanner");
            const textEl = document.getElementById("adminLockBannerText");
            if (!banner || !textEl) return;
            if (!lockData || lockData.sessionId === CLIENT_SESSION_ID || Date.now() - Number(lockData.touchedAt || 0) > 120000) {
                banner.classList.add("hidden"); return;
            }
            textEl.textContent = `${lockData.displayName}: админ одоо засварлаж байна. Ижил тоглолтыг зэрэг засахаас зайлсхийнэ үү.`;
            banner.classList.remove("hidden");
        }
        async function loadConflictArchive() {
            if (currentUser?.role !== "superadmin") return;
            try { conflictArchiveCache = requireOk(await apiRequest("archiveList")).entries || []; renderConflictArchiveList(); }
            catch (err) { showToast(err.message, "error"); }
        }
        function sameMatchResult(match, previous) {
            if (!previous) return true;
            return ['homeScore','awayScore','goals','cards'].every(key =>
                JSON.stringify(match[key]) === JSON.stringify(previous[key]));
        }

        function canCorrectFinishedMatch(match, previous = draftBaseSnapshot?.matches.find(item => item.id === match.id)) {
            return serverFtCorrection && currentUser?.role === 'superadmin' &&
                previous?.status === 'finished' && match.status === 'finished';
        }

        async function handleMasterSave(fromTimer=false, matchDecision=null) {
            if(activeAdminSubTab==='admins')return;
            if (timerBusy && !fromTimer) return;
            if(activeAdminSubTab==='news')return saveNews();
            if(activeAdminSubTab==='media')return document.getElementById('mediaAdminForm')?.requestSubmit();
            if(activeAdminSubTab==='traffic'&&!hasUnsavedChanges)return;
            if (!adminDraft || !currentUser || saving) return;
            if (serverApiVersion !== 2) { showToast("Apps Script-ийн Code.gs-г шинэчлээд Deploy → Manage deployments → New version хийнэ үү.", "error"); return; }
            if (!synced || !Number.isInteger(draftBaseRevision) || draftBaseRevision < 1) {
                showToast("Google Sheets-тэй холбогдсоны дараа дахин нэвтэрнэ үү.", "error"); return;
            }
            if (goalEdit || goalForm || cardForm) {
                showToast("Засаж буй гоолоо эхлээд баталгаажуулах эсвэл болих товч дарна уу.", "warning"); return;
            }
            const proposed = JSON.parse(JSON.stringify(adminDraft));
            if(proposed.matches.some(m=>m.goals.some(g=>Object.prototype.hasOwnProperty.call(g,'assistPlayerId'))) && serverAssistVersion!==1){showToast("Ассист хадгалахад Code.gs V2.8 шаардлагатай. Deploy хийнэ үү.","error");return;}
            if (proposed.matches.some(m=>m.status==='postponed') && serverMatchStatusVersion!==1) {
                showToast("Хойшилсон төлөвийг хадгалахад Code.gs V2.6 шаардлагатай. Одоогийн deployment-ээ шинэчилнэ үү.", "error"); return;
            }
            if (proposed.matches.some(m => !Number.isInteger(m.homeScore) || !Number.isInteger(m.awayScore) || m.homeScore < 0 || m.awayScore < 0 || m.homeScore > 999 || m.awayScore > 999)) {
                showToast("Оноог 0–999 хооронд бүхэл тоогоор оруулна уу.", "error"); return;
            }
            if (proposed.matches.some(m => !/^([01]\d|2[0-3]):[0-5]\d$/.test(m.time))) {
                showToast("Тоглолтын цагийг HH:MM хэлбэрээр бүрэн оруулна уу.", "error"); return;
            }
            proposed.matches.forEach(m => {
                if (m.status === "upcoming") { m.homeScore=0; m.awayScore=0; m.goals=[]; m.cards=[]; }
            });
            const data = stripMetaForCompare(proposed), base = stripMetaForCompare(draftBaseSnapshot);
            const ftCorrectionMatchIds = data.matches.filter(match => {
                const previous = base.matches.find(item => item.id === match.id);
                return !match.backfill && canCorrectFinishedMatch(match, previous) && !sameMatchResult(match, previous);
            }).map(match => match.id);
            const unfinished = fromTimer ? [] : data.matches.filter(match => {
                const previous = base.matches.find(item => item.id === match.id);
                return previous && !match.backfill && previous.status !== 'finished' && ['live','finished'].includes(match.status) &&
                    (!sameMatchResult(match, previous) || match.status === 'finished');
            });
            if (unfinished.length && !matchDecision) {
                askConfirmation('Тоглолт дууссан уу?', 'Тоглолтын мэдээллийг хадгалахын өмнө төлөвийг сонгоно уу.',
                    'Тийм, дууссан', () => handleMasterSave(false, 'finish'), false,
                    {label:'Үгүй, үргэлжилж байгаа', run:() => handleMasterSave(false, 'continue')});
                return;
            }
            const finishMatchId = matchDecision === 'finish' && unfinished.length === 1 ? unfinished[0].id : '';
            if (matchDecision === 'finish' && (!finishMatchId || !serverMatchQuickUpdate)) {
                showToast(!finishMatchId ? 'Тоглолт бүрийн дуусгалтыг тусад нь баталгаажуулна уу.' :
                    'Энэ сервер тоглолтыг хадгалалттай хамт дуусгах боломжгүй байна.', 'warning');
                return;
            }
            for (const match of unfinished) {
                if (match.status === 'finished') match.status = 'live';
            }
            const isScore=currentUser.role==='scoreadmin';
            const resultFields=['status','homeScore','awayScore','goals','cards'];
            const scoreMatches=isScore?data.matches.filter(match=>{
                const prior=base.matches.find(m=>m.id===match.id);
                return prior&&resultFields.some(k=>JSON.stringify(match[k])!==JSON.stringify(prior[k]));
            }):[];
            if(isScore&&scoreMatches.length!==1){
                showToast('Нэг удаад нэг тоглолтын өөрчлөлт хадгална уу.','warning');return;
            }
            const scoreMatch=scoreMatches[0];
            const scoreBase=isScore&&draftRawState?.revision===draftBaseRevision?draftRawState.matches.find(m=>m.id===scoreMatch.id):null;
            if(isScore&&!scoreBase){showToast('Эх мэдээллийг дахин татаж засна уу.','warning');return;}
            const signature = JSON.stringify([draftBaseRevision, data, finishMatchId, ftCorrectionMatchIds]);
            if (lastConflictSignature === signature) {
                showToast("Энэ хувилбар архивлагдсан. Самбараа хааж дахин нээгээд шинэ мэдээлэл дээр засна уу.", "warning"); return;
            }
            if (!pendingSave || pendingSave.signature !== signature) {
                pendingSave = {signature, id: `save_${Date.now()}_${Math.random().toString(36).slice(2,10)}`};
            }
            saving = true; syncEpoch++;
            const preferredMatchId = document.getElementById("admMatchSelect")?.value;
            const saveBtn = document.getElementById("masterSaveBtn");
            const previous = saveBtn.innerHTML;
            const workspace = document.getElementById("adminWorkspace");
            const tabs = document.getElementById("adminSubTabs");
            workspace.inert = true; tabs.inert = true;
            saveBtn.disabled = true; saveBtn.innerHTML = "⏳ Google Sheets-д хадгалж байна...";
            try {
                const r = isScore?await apiRequest('abScoreSave',{baseRevision:draftBaseRevision,baseMatch:scoreBase,
                    matchId:scoreMatch.id,requestId:pendingSave.id,finish:finishMatchId===scoreMatch.id,
                    patch:Object.fromEntries(resultFields.map(k=>[k,scoreMatch[k]]))}):
                    await apiRequest("save", {baseRevision: draftBaseRevision, base, saveId: pendingSave.id, data, matchStatusVersion:1, assistVersion:1, matchClockVersion:1, goalTypeVersion:serverGoalTypeVersion, matchBackfillVersion:Number(serverBackfill), publicMenuVisibilityVersion:serverMenuVisibility ? 1 : 0, ...(finishMatchId ? {finishMatchId} : {}), ...(ftCorrectionMatchIds.length ? {ftCorrectionMatchIds} : {})});
                if (!r.ok && r.code === "CONFLICT" && (!isScore||r.archived)) {
                    if (r.data) applyServerState(r.data);
                    lastConflictSignature = signature;
                    markDraftDirty(true);
                    showToast("Зэрэг засвар зөрчилдлөө. Таны хувилбар архивлагдсан. Самбараа дахин нээгээд засна уу.", "warning");
                    return;
                }
                requireOk(r);
                if (!applyServerState(r.data)) throw new Error("Серверээс хуучин revision ирлээ. Дахин шалгана уу.");
                resetDraftFromServer(preferredMatchId);
                setConnectionIndicator(true);
                showToast(r.warning ? "✅ Үндсэн мэдээлэл хадгалагдлаа. " + r.warning : "✅ Бүх өөрчлөлт хадгалагдлаа!", r.warning ? "warning" : "success");
            } catch (err) {
                markDraftDirty(true);
                showToast(`Хадгалалт баталгаажаагүй: ${err.message}. Засвар самбарт үлдсэн. Дахин хадгалах боломжтой.`, "error");
            } finally {
                saving=false; syncEpoch++; workspace.inert=false; tabs.inert=false;
                saveBtn.disabled=false; saveBtn.innerHTML=previous;
                if(activeAdminSubTab==='traffic')updateNewsSaveLabel();
            }
        }

        // 7. HEADER & NAVIGATION RENDERING
        function adminUrl(matchId) {
            return typeof matchId==='string' && /^[A-Za-z0-9_-]{1,100}$/.test(matchId) ?
                '/admin/?match='+encodeURIComponent(matchId) : '/admin/';
        }

        function requestedAdminMatch() {
            const id=new URLSearchParams(location.search).get('match') || location.hash.match(LEGACY_ADMIN_HASH)?.[1];
            return id && /^[A-Za-z0-9_-]{1,100}$/.test(id) ? id : null;
        }

        function renderHeaderAuth() {
            const box=document.getElementById('headerAuthControls');
            if(!box)return;
            box.innerHTML=`<a class="px-3 py-1.5 sm:py-2 rounded-xl bg-brand-600 hover:bg-brand-500 text-white font-display font-bold text-xs"
                href="/admin/">${currentUser?'Админ самбар':'Нэвтрэх'}</a>`;
        }

        function renderSettingsTexts() {
            const s = appState.settings || DEFAULT_SETTINGS;
            const setText = (id, val) => {
                const el = document.getElementById(id);
                if (el) el.textContent = val;
            };
            setText("hdrLeagueTitle", s.leagueTitle);
            setText("hdrSeasonBadge", s.seasonBadge);
            setText("hdrLeagueSubtitle", s.leagueSubtitle);
            setText("schedTitle", s.scheduleTitle);
            setText("schedSubtitle", s.scheduleSubtitle);
            setText("standingsTitle", s.standingsTitle);
            setText("standingsSubtitle", s.standingsSubtitle);
            setText("tieBreakerTitle", s.tieBreakerTitle);
            setText("tieBreakerText", s.tieBreakerText);
            setText("prizeSecTitle", s.prizeSecTitle);
            setText("prizeSecSubtitle", s.prizeSecSubtitle);
            setText("teamsSubtitle", `Нийт ${appState.teams.length} баг • ${s.teamsSubtitle}`);
            const legacyFooter="© 2026 он • FC SUU FUTSAL LEAGUE • Компанийн дотоод футзалын лиг";
            setText("footerText", s.footerText===legacyFooter ? DEFAULT_SETTINGS.footerText : s.footerText);
            document.title = `${s.leagueTitle} • ${s.seasonBadge}`;
            const menu = readMenuVisibility(s[MENU_VISIBILITY]);
            PUBLIC_NAV.forEach(item=>{
                const button = document.getElementById('nav-'+item.id);
                const label = publicNavLabel(s,item);
                button.querySelector('.nav-label').textContent = label;
                button.title = label;
                button.hidden = !menu[item.id];
            });
            document.getElementById('footerGuidelinesLink').textContent=s.navMain_guidelines.trim()||'Удирдамж';
        }

        function switchMainTab(tabId, updateUrl = true, preserveHidden = tabId !== "home") {
            const tabs = ["home", "schedule", "standings", "scorers", "teams", "stats", "calendar", "media", "news", "guidelines"];
            if(tabId==='standings')tabId='schedule';
            if(!tabs.includes(tabId))tabId='home';
            const menu = readMenuVisibility(appState.settings[MENU_VISIBILITY]);
            const menuId = tabId === 'home' ? 'schedule' : tabId;
            if (!preserveHidden && menu[menuId] === false) tabId = PUBLIC_NAV.find(({id})=>menu[id]).id;
            preserveHiddenPublicTab = preserveHidden;
            if(updateUrl){setMobileMenu('main',false);newsDetailId='';setPublicRoute(tabId,tabId==='media'?mediaTab:'');}
            const changed=activeMainTab!==tabId;
            if(changed) {
                expandedMatchId=null;
                if(tabId==='home'){
                    homeOpenRound=undefined;
                    homeOpenResult=null;
                }
            }
            if(changed&&activeMainTab==='media') {
                const player=document.getElementById('mediaPlayer');
                player.replaceChildren(); player.dataset.video='';
            }
            activeMainTab = tabId;
            document.getElementById('schedulePrizePool').classList.toggle('hidden',tabId!=='schedule');
            tabs.forEach(t => {
                const navBtn = document.getElementById(`nav-${t}`);
                const sec = document.getElementById(`tab-${t}`);
                const visible=t===tabId || (t==='schedule' && tabId==='home') || (t==='standings' && tabId==='schedule');
                if(sec)sec.classList.toggle('hidden',!visible);
                if (navBtn) {
                    navBtn.setAttribute("aria-current",t===tabId?"page":"false");
                    navBtn.className = t === tabId
                        ? "px-3 py-2 rounded-xl whitespace-nowrap transition-all flex items-center gap-1.5 bg-brand-500/15 text-brand-400 border border-brand-500/35"
                        : "px-3 py-2 rounded-xl whitespace-nowrap transition-all flex items-center gap-1.5 text-slate-400 hover:text-white border border-transparent";
                }
            });
            if (tabId === "stats") renderStatistics();
            if (tabId === "calendar") renderCalendar();
            if (tabId === "news") {renderNewsContent();refreshPublicNews();}
            if (tabId === "media") {renderPublicMedia();refreshPublicMedia();}
            if (tabId === "schedule" || tabId === "home") {
                if(changed)renderScheduleTab();
                if(tabId==='schedule' && (changed||updateUrl))window.scrollTo({top:0});
                renderHomeNews();refreshPublicNews();
            }
            if (tabId === "guidelines") loadGuidelines();
            recordTrafficView();
        }

        // 8. TAB 1: SCHEDULE TAB
        function selectRoundFilter(roundKey) {
            const next=String(roundKey);
            if(mobileScheduleMedia.matches) mobileRoundFilter = next;
            else selectedRoundFilter = next;
            selectedTeamScheduleFilter = null;
            expandedMatchId=null;
            renderScheduleTab();
        }

        function filterScheduleByTeam(teamId) {
            selectedTeamScheduleFilter = teamId;
            expandedMatchId=null;
            selectedRoundFilter = "ALL";
            switchMainTab("schedule");
            renderScheduleTab();
            document.getElementById('scheduleHeading').scrollIntoView({behavior:'smooth'});
        }

        function clearTeamScheduleFilter() {
            selectedTeamScheduleFilter = null;
            selectedRoundFilter = "ALL"; mobileRoundFilter="ALL";
            renderScheduleTab();
        }

        function toggleMatchExpand(matchId) {
            expandedMatchId=expandedMatchId===matchId?null:matchId;
            renderScheduleTab();
            document.getElementById('match-toggle-'+matchId)?.focus({preventScroll:true});
        }

        // V4.4: group by actual saved match status, not by date alone.
        function compareRoundDates(a,b) {
            return String(a.round.dateISO || '9999-12-31').localeCompare(String(b.round.dateISO || '9999-12-31')) || a.round.round-b.round.round;
        }

        function buildHomeScheduleEntries(rounds, matches, roundFilter, teamFilter, today) {
            const entries = rounds.filter(r => roundFilter === "ALL" || teamFilter || String(r.round) === String(roundFilter)).map(r => {
                const roundMatches = matches.filter(m => Number(m.round) === Number(r.round) && (!teamFilter || m.homeTeamId === teamFilter || m.awayTeamId === teamFilter)).sort((a,b)=>String(a.time || '').localeCompare(String(b.time || '')));
                const done = roundMatches.filter(m=>m.status === 'finished').length;
                const live = roundMatches.some(m=>m.status === 'live');
                const allDone = roundMatches.length > 0 && done === roundMatches.length;
                const hasUpcoming = roundMatches.some(m=>m.status === 'upcoming');
                const postponed = roundMatches.filter(m=>m.status === 'postponed').length;
                const dateKnown = /^\d{4}-\d{2}-\d{2}$/.test(r.dateISO || '');
                const overdue = !live && hasUpcoming && dateKnown && r.dateISO < today;
                const future = !live && hasUpcoming && dateKnown && r.dateISO >= today;
                return {round:r,matches:roundMatches,done,live,allDone,overdue,future,postponed};
            }).filter(e=>!teamFilter || e.matches.length);
            // Choose the next round from all upcoming rounds in the current view.
            const next = entries.filter(e=>e.future).sort(compareRoundDates)[0];
            for (const e of entries) {
                e.isNext = e === next;
                e.group = e.live ? 0 : e.isNext ? 1 : e.future ? 2 : e.overdue ? 3 : e.allDone ? 5 : 4;
            }
            return entries.sort((a,b)=>a.group-b.group || (a.group===5 ? compareRoundDates(b,a) : compareRoundDates(a,b)));
        }

        // V4.9: use saved FT results, independent of the selected schedule filter.
        // No writes to Sheets, admin draft, news storage, or the API.
        function buildHomeOverview(state) {
            const matches = Array.isArray(state.matches) ? state.matches : [];
            const dates = new Map((state.rounds || []).map(r => [Number(r.round), String(r.dateISO || '')]));
            const dateOf = m => dates.get(Number(m.round)) || '';
            const finished = matches.filter(m => m.status === 'finished').slice().sort((a,b) => {
                const da=dateOf(a), db=dateOf(b);
                if(da && db && da!==db) return db.localeCompare(da);
                if((!da || !db) && Number(a.round)!==Number(b.round)) return Number(b.round)-Number(a.round);
                return String(b.time || '').localeCompare(String(a.time || '')) || Number(b.round)-Number(a.round) || String(b.id).localeCompare(String(a.id),undefined,{numeric:true});
            });
            const latest = finished[0] || null;
            const round = latest ? Number(latest.round) : null;
            const roundMatches = latest ? matches.filter(m => Number(m.round) === round) : [];
            const played = roundMatches.filter(m => m.status === 'finished');
            const goals = played.reduce((sum,m)=>sum+Number(m.homeScore || 0)+Number(m.awayScore || 0),0);
            let yellow=0, red=0;
            for(const m of played) for(const c of m.cards || []) {
                if(c.type==='yellow') yellow++;
                else if(c.type==='red') red++;
            }
            return {total:matches.length,done:finished.length,recent:finished.slice(0,3),round,date:latest?dateOf(latest):'',roundTotal:roundMatches.length,roundDone:played.length,goals,average:played.length?(goals/played.length):null,yellow,red};
        }

        function renderHomeOverview() {
            const root = document.getElementById('homeOverview');
            if(!root) return;
            const d = buildHomeOverview(appState);
            const percent = d.total ? Math.round(100*d.done/d.total) : 0;
            const recent = d.recent.length ? `<div class="home-recent-list">${d.recent.map(m=>{
                const h=getTeamById(m.homeTeamId),a=getTeamById(m.awayTeamId);
                return `<div class="home-result-item"><div class="home-result-row"><div class="home-result-team home"><span>${esc(h.name)}</span><span class="home-team-dot" aria-hidden="true">${esc(h.emoji)}</span></div><span class="home-result-score">${esc(m.homeScore)} – ${esc(m.awayScore)}</span><div class="home-result-team"><span class="home-team-dot" aria-hidden="true">${esc(a.emoji)}</span><span>${esc(a.name)}</span></div></div><div class="home-result-meta">${esc(m.round)}-р тойрог · FT</div></div>`;
            }).join('')}</div>` : '<p class="home-overview-note">Дууссан тоглолт хараахан бүртгэгдээгүй байна.</p>';
            const rows=[['⚽ Нийт гоол',d.goals],['📈 Дундаж гоол',d.average===null?'—':d.average.toFixed(2)],['🟨 Шар карт',d.yellow],['🟥 Улаан карт',d.red]];
            const roundNote = d.round===null?'Тоглолт дууссаны дараа шинэчлэгдэнэ.':`${d.round}-р тойрог · ${d.roundDone}/${d.roundTotal} тоглолт дууссан`;
            const html = `
              <section class="home-overview-card" aria-labelledby="homeProgressTitle">
                <h3 id="homeProgressTitle" class="home-overview-title"><span aria-hidden="true">⚽</span> Нийт явагдсан тоглолт</h3>
                <div class="home-progress-panel"><div class="home-progress-number">${d.done}<span class="home-progress-total">/${d.total}</span></div><div class="home-overview-note">Улирлын явц</div></div>
                <div class="home-progress-track" role="progressbar" aria-label="Улирлын явц" aria-valuemin="0" aria-valuemax="${Math.max(1,d.total)}" aria-valuenow="${d.done}" aria-valuetext="${d.done}/${d.total} тоглолт дууссан"><div class="home-progress-fill" style="width:${percent}%"></div></div>
                <div class="home-progress-caption home-overview-note"><span>${d.total-d.done} тоглолт үлдсэн</span><span>${percent}%</span></div>
              </section>
              <section class="home-overview-card" aria-labelledby="homeRecentTitle">
                <h3 id="homeRecentTitle" class="home-overview-title"><span aria-hidden="true">🕒</span> Сүүлийн 3 тоглолтын үр дүн</h3>
                ${recent}
              </section>
              <section class="home-overview-card" aria-labelledby="homeLatestStatsTitle">
                <h3 id="homeLatestStatsTitle" class="home-overview-title"><span aria-hidden="true">📊</span> Сүүлийн тоглолтын статистик</h3>
                <p class="home-overview-note">${esc(roundNote)}</p>
                <dl class="home-stat-list">${rows.map(([label,value])=>`<div class="home-stat-row"><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>
                <button type="button" class="home-overview-link" onclick="switchMainTab('stats');window.scrollTo({top:0,behavior:'smooth'})">Дэлгэрэнгүй статистик →</button>
              </section>`;
            // Avoid replacing focusable nodes on a poll or round selection when data is unchanged.
            if(root.dataset.overviewMarkup!==html){root.innerHTML=html;root.dataset.overviewMarkup=html;}
        }

        function preferredRound(entries) {
            const today=todayISO();
            const live=entries.filter(entry=>entry.live);
            const closestLive=live.filter(entry=>entry.round.dateISO && entry.round.dateISO<=today).at(-1) || live[0];
            return closestLive || entries.find(entry=>entry.isNext) || entries.filter(entry=>entry.overdue).at(-1) ||
                entries.find(entry=>entry.matches.some(match=>match.status==='upcoming')) ||
                entries.find(entry=>entry.postponed) || entries.find(entry=>entry.allDone) || entries[0];
        }

        function roundSummary(entry, state, expandable=true) {
            const {round,live,done,allDone,overdue,isNext,postponed,matches}=entry;
            const status=allDone?'✓ Дууссан':live?'LIVE':isNext?'Дараагийн тойрог':overdue?'Үр дүн хүлээгдэж байна':postponed?'Хойшилсон тоглолттой':'Товлогдсон';
            const resting=round.resting ? 'Өнжих: '+getTeamById(round.resting,state).name : 'Өнжих баггүй';
            return `<span><strong>${esc(round.title||round.round+'-р тойрог')}</strong><span class="round-toggle-meta">
                <span>${esc(round.dateLabel)}</span><span>${esc(resting)}</span>
                <span>${status} · ${done}/${matches.length} тоглолт дууссан</span></span></span>
                ${expandable?'<span class="round-chevron" aria-hidden="true">▾</span>':''}`;
        }
        function renderMobileStandings(){
            const root=document.getElementById('mobileHomeStandings'); if(!root)return;
            root.hidden=activeMainTab!=='home'||!mobileScheduleMedia.matches;
            if(root.hidden){root.innerHTML='';return;}
            const rows=calculateStandings();
            root.innerHTML=`<div class="flex items-center justify-between gap-2 mb-2"><h3 class="font-display font-extrabold text-white text-base">Байрын хүснэгт</h3><button type="button" class="home-overview-link" onclick="switchMainTab('standings');window.scrollTo({top:0,behavior:'smooth'})">Бүрэн хүснэгт →</button></div><div class="fotmob-card rounded-xl overflow-hidden"><table class="v5-standings-table" aria-label="Байрын товч хүснэгт"><thead><tr><th>#</th><th>Баг</th><th title="Тоглосон">ТГ</th><th title="Хожил">Х</th><th title="Тэнцээ">Т</th><th title="Хожигдол">ХГ</th><th>Оноо</th></tr></thead><tbody>${rows.map((r,i)=>`<tr><td>${i+1}</td><td><span aria-hidden="true">${esc(r.team.emoji)}</span> <strong>${esc(r.team.name)}</strong></td><td>${r.played}</td><td>${r.wins}</td><td>${r.draws}</td><td>${r.losses}</td><td>${r.pts}</td></tr>`).join('')}</tbody></table></div>`;
        }
        function renderHomeRounds(entries) {
            const ordered=entries.slice().sort(compareRoundDates);
            const today=todayISO();
            const next=ordered.find(entry=>/^\d{4}-\d{2}-\d{2}$/.test(entry.round.dateISO) &&
                entry.round.dateISO>=today && entry.matches.some(match=>match.status==='upcoming'||match.status==='live'));
            const mobile=mobileScheduleMedia.matches;
            const completed=ordered.filter(entry=>entry.allDone);
            const upcoming=mobile ? (next?[next]:[]) : ordered.filter(entry=>!entry.allDone);
            const initial=next?.round.round;
            const manualSelection=homeOpenRound===null || upcoming.some(entry=>entry.round.round===homeOpenRound);
            const open=mobile || !manualSelection ? initial : homeOpenRound;
            const selectedUpcoming=upcoming.find(entry=>entry.round.round===open);
            const selectedResult=completed.find(entry=>entry.round.round===homeOpenResult);
            if(!selectedUpcoming?.matches.some(match=>match.id===expandedMatchId) &&
                !selectedResult?.matches.some(match=>match.id===expandedMatchId))expandedMatchId=null;
            const results=renderCompletedRounds(completed,homeOpenResult,true);
            const schedule=upcoming.map(entry=>{
                const round=entry.round.round;
                const expanded=round===open;
                const summary=roundSummary({...entry,isNext:entry===next},appState,!mobile);
                const header=mobile ? `<div class="round-toggle schedule-round-header px-3.5 py-3">${summary}</div>` :
                    `<button type="button" id="home-round-${round}" class="round-toggle schedule-round-header px-3.5 sm:px-5 py-3"
                        onclick="toggleHomeRound(${round})" aria-expanded="${expanded}" aria-controls="home-round-matches-${round}">
                        ${summary}
                    </button>`;
                return `<section class="fotmob-card rounded-2xl overflow-hidden" data-schedule-round="${round}">
                    ${header}
                    <div id="home-round-matches-${round}" ${expanded?'':'hidden'}>
                        ${expanded?entry.matches.map(renderMatchRowAndDetails).join('')||'<p class="p-4 text-xs">Энэ тойрогт тоглолт бүртгэгдээгүй байна.</p>':''}
                    </div>
                </section>`;
            }).join('');
            document.getElementById('scheduleCardsContainer').innerHTML=results+schedule || '<p class="news-box">Ойрын тойрог товлогдоогүй байна.</p>';
        }

        function toggleHomeRound(round, completed=false) {
            const button=document.getElementById('home-round-'+round);
            const open=button.getAttribute('aria-expanded')==='true'?null:round;
            if(completed)homeOpenResult=open;
            else homeOpenRound=open;
            renderScheduleTab();
            document.getElementById('home-round-'+round)?.focus({preventScroll:true});
        }

        function renderCompletedRounds(entries, open, home=false) {
            if(!entries.length)return '';
            const prefix=home?'home-round':'schedule-result';
            const action=home?'toggleHomeRound':'toggleScheduleResult';
            const selected=entries.find(entry=>entry.round.round===open);
            return `<section aria-label="Дууссан тойргууд"><div class="completed-round-grid">${entries.map(entry=>{
                const r=entry.round;
                return `<button type="button" class="fotmob-card completed-round-card" id="${prefix}-${r.round}"
                    aria-expanded="${r.round===open}" aria-controls="${prefix}-details" onclick="${action}(${r.round}${home?',true':''})">
                    <strong>${esc(r.title || `${r.round}-р тойрог`)}</strong><span>${esc(r.dateLabel)}</span>
                    <span>${entry.done} тоглолт дууссан <span aria-hidden="true">▾</span></span></button>`;
            }).join('')}</div><div class="fotmob-card rounded-2xl completed-round-results" id="${prefix}-details" ${selected?'':'hidden'}>
                ${selected?`<h4 class="schedule-section-label">${esc(selected.round.title || `${open}-р тойрог`)}</h4>${selected.matches.map(renderMatchRowAndDetails).join('')}`:''}
            </div></section>`;
        }

        function toggleScheduleResult(round) {
            const button=document.getElementById(`schedule-result-${round}`);
            openScheduleResult=button.getAttribute('aria-expanded')==='true'?null:round;
            expandedMatchId=null;
            renderScheduleTab();
            document.getElementById(`schedule-result-${round}`)?.focus({preventScroll:true});
        }

        function renderScheduleTab() {
            if(isAdminPage)return;
            renderHomeOverview();
            renderMobileStandings();
            const home=activeMainTab==='home';
            const pillsBar=document.getElementById('roundPillsBar');
            const teamBanner=document.getElementById('teamScheduleFilterBanner');
            const cardsContainer=document.getElementById('scheduleCardsContainer');
            const allEntries=buildHomeScheduleEntries(appState.rounds,appState.matches,'ALL',null,todayISO());
            pillsBar.hidden=home;
            teamBanner.hidden=home;
            document.getElementById('homeScheduleLink').hidden=!home;
            if(home){
                document.getElementById('mobileRoundControl').hidden=true;
                renderHomeRounds(allEntries);
                return;
            }
            const info = new Map(allEntries.map(e=>[String(e.round.round),e]));
            const mobile=mobileScheduleMedia.matches;
            const nextEntry=preferredRound(allEntries);
            if(!['AUTO','ALL'].includes(mobileRoundFilter)&&!info.has(mobileRoundFilter))mobileRoundFilter='ALL';
            const mobileControl=document.getElementById('mobileRoundControl');
            if(mobileControl)mobileControl.hidden=!mobile;
            if(mobileControl)mobileControl.innerHTML=mobile?`<label for="mobileRoundSelect" class="block text-xs text-slate-400 mb-1">Тойрог сонгох</label><select id="mobileRoundSelect" class="v5-select" onchange="selectRoundFilter(this.value)"><option value="ALL" ${mobileRoundFilter==='ALL'&&!selectedTeamScheduleFilter?'selected':''}>Бүх тойрог</option><option value="AUTO" ${mobileRoundFilter==='AUTO'&&!selectedTeamScheduleFilter?'selected':''}>${esc(nextEntry ? (nextEntry.live?'Явагдаж буй':nextEntry.isNext?'Дараагийн':'Сүүлийн / хүлээгдэж буй')+' · '+nextEntry.round.round+'-р тойрог' : 'Тойрог байхгүй')}</option>${appState.rounds.map(r=>`<option value="${Number(r.round)}" ${!selectedTeamScheduleFilter&&mobileRoundFilter===String(r.round)?'selected':''}>${esc(r.title||r.round+'-р тойрог')}${info.get(String(r.round))?.allDone?' · ✓ Дууссан':''}</option>`).join('')}</select>`:'';
            const selected = key=>!selectedTeamScheduleFilter && String(selectedRoundFilter)===key;
            pillsBar.innerHTML = `<button type="button" class="round-all ${selected('ALL')?'round-selected':''}" onclick="selectRoundFilter('ALL')" aria-pressed="${selected('ALL')}">▦ Бүх тойрог</button>`+appState.rounds.map(r=>{
                const key=String(r.round),e=info.get(key),status=e?.live?'LIVE':e?.allDone?'✓ Дууссан':e?.isNext?'Дараагийн':e?.overdue?'Хүлээгдэж буй':e?.postponed?'Хойшилсон':'Тойрог';
                const cls=e?.live?'round-live':e?.allDone?'round-done':e?.isNext?'round-next':'';
                return `<button type="button" class="${cls} ${selected(key)?'round-selected':''}" onclick="selectRoundFilter('${key}')" aria-pressed="${selected(key)}" aria-label="${esc(r.title)} — ${status}" title="${esc(r.title)} — ${status}"><span class="round-n">${esc(key.padStart(2,'0'))}</span><span class="round-desc">${status}</span></button>`;
            }).join('');
            // Team Filter Banner if active
            if (selectedTeamScheduleFilter) {
                const fTeam = getTeamById(selectedTeamScheduleFilter);
                teamBanner.classList.remove("hidden");
                teamBanner.innerHTML = `
                    <div class="px-3.5 py-2.5 rounded-xl bg-brand-500/10 border border-brand-500/30 flex items-center justify-between gap-2 text-xs">
                        <span class="font-display font-bold text-brand-300">
                            Шүүлтүүр: ${esc(fTeam.emoji)} ${esc(fTeam.name)} багийн бүх тоглолт
                        </span>
                        <button type="button" onclick="clearTeamScheduleFilter()" class="px-2.5 py-1 rounded-lg bg-[#142237] text-slate-300 hover:text-white font-display font-bold">
                            ✕ Буцах
                        </button>
                    </div>
                `;
            } else {
                teamBanner.classList.add("hidden");
                teamBanner.innerHTML = "";
            }

            // All rounds stay accessible, with live and next fixtures first.
            let entries = buildHomeScheduleEntries(appState.rounds, appState.matches, selectedRoundFilter, selectedTeamScheduleFilter, todayISO());
            if(mobile&&!selectedTeamScheduleFilter){
                const entry=mobileRoundFilter==='AUTO'?nextEntry:info.get(mobileRoundFilter);
                entries=mobileRoundFilter==='ALL'?allEntries:entry?[entry]:[];
            }
            const showGroups = mobile ? ['ALL','AUTO'].includes(mobileRoundFilter)||!!selectedTeamScheduleFilter : selectedRoundFilter === 'ALL' || !!selectedTeamScheduleFilter;
            const groupLabels = ['Явагдаж буй тоглолт', 'Дараагийн тоглолтууд', 'Удахгүй болох тойргууд', 'Үр дүн хүлээгдэж буй тойргууд', 'Бусад / хойшилсон тойрог', 'Дууссан тоглолтууд'];
            const completed=entries.filter(entry=>entry.allDone);
            const resultOpen=openScheduleResult===undefined&&entries.length===1 ? completed[0]?.round.round : openScheduleResult;
            cardsContainer.innerHTML = entries.filter(entry=>!entry.allDone).map((entry,index) => {
                const {round:r,matches:roundMatches,done,live,allDone,overdue,isNext,postponed} = entry;
                const groupTitle = showGroups && (index === 0 || entries[index-1].group !== entry.group) ? `<h3 class="schedule-section-label">${groupLabels[entry.group]}</h3>` : '';
                const stateLabel = live ? '<span class="schedule-state-label schedule-state-live">● LIVE</span>' : isNext && showGroups ? '<span class="schedule-state-label schedule-state-next">Дараагийн тойрог</span>' : allDone ? '<span class="schedule-state-label schedule-state-done">✓ Дууссан</span>' : overdue ? '<span class="schedule-state-label schedule-state-pending">Үр дүн хүлээгдэж байна</span>' : postponed ? '<span class="schedule-state-label schedule-state-pending">Хойшилсон тоглолттой</span>' : '';
                const roundClass = allDone ? 'schedule-round-finished' : (isNext && showGroups) ? 'schedule-round-next' : '';

                const attendingNames = r.attending.map(tid => {
                    const t = getTeamById(tid);
                    return `${esc(t.emoji)} ${esc(t.name)}`;
                }).join(" • ");
                const byeTeam = r.resting ? getTeamById(r.resting) : null;

                const matchRowsHtml = roundMatches.map(m => renderMatchRowAndDetails(m)).join("") || `<p class="p-4 text-xs text-slate-400">Энэ тойрогт тоглолт бүртгэгдээгүй байна.</p>`;

                return `
                    ${groupTitle}
                    <div class="fotmob-card rounded-2xl overflow-hidden shadow-lg ${roundClass}" data-schedule-round="${Number(r.round)}">
                        <!-- Round Card Header -->
                        <div class="schedule-round-header px-3.5 sm:px-5 py-3 bg-[#142237] border-b border-white/[0.08] space-y-2">
                            ${stateLabel ? `<div class="flex items-center justify-between gap-2 flex-wrap">${stateLabel}<span class="text-[11px] text-slate-400">${done}/${roundMatches.length} тоглолт дууссан</span></div>` : ''}
                            <div class="round-heading flex items-center justify-between gap-2">
                                <div class="flex items-center gap-2">
                                    <span class="schedule-round-title px-2.5 py-0.5 rounded-full bg-brand-500/15 text-brand-400 border border-brand-500/30 text-[11px] font-display font-extrabold">
                                        ${esc(r.title || `${r.round}-р тойрог`)}
                                    </span>
                                    <span class="font-display font-bold text-xs sm:text-sm text-white">
                                        ${esc(r.dateLabel)}
                                    </span>
                                </div>
                                <span class="round-bye text-[11px] font-display font-bold text-amber-400 shrink-0">
                                    ${byeTeam ? `Өнжих: ${esc(byeTeam.emoji)} ${esc(byeTeam.name)}` : "Бүх баг"}
                                </span>
                            </div>
                            <div class="text-[11px] text-slate-400 leading-snug">
                                <span class="font-semibold text-slate-300">Ирэх ${r.attending.length} баг:</span> ${attendingNames}
                            </div>
                        </div>

                        <!-- Match Rows -->
                        <div class="divide-y divide-white/[0.06]">
                            ${matchRowsHtml}
                        </div>
                    </div>
                `;
            }).join("") + (completed.length ?
                `${showGroups?'<h3 class="schedule-section-label">Дууссан тоглолтууд</h3>':''}${renderCompletedRounds(completed,resultOpen)}` : '');
        }

        function renderMatchRowAndDetails(m) {
            const home = getTeamById(m.homeTeamId);
            const away = getTeamById(m.awayTeamId);
            const isExpanded = expandedMatchId===m.id;
            const panelId = 'match-details-'+esc(m.id);

            let centerBadge = "";
            if (m.status === "live") {
                centerBadge = `
                    <strong class="match-header-score">${scoreText([m.homeScore, m.awayScore])}</strong>
                    <span class="match-status" data-status="live"><span aria-hidden="true" class="w-1.5 h-1.5 rounded-full bg-emerald-400 live-dot"></span>LIVE</span>
                `;
            } else if (m.status === "finished") {
                centerBadge = `
                    <strong class="match-header-score schedule-score-finished">${scoreText([m.homeScore, m.awayScore])}</strong>
                    <span class="match-status schedule-score-finished-label">✓ FT</span>
                `;
            } else if (m.status === "postponed") {
                centerBadge = `<span class="match-status" data-status="postponed">Хойшилсон</span><span class="match-kickoff">${esc(m.time)}</span>`;
            } else {
                centerBadge = `<span class="match-kickoff">${esc(m.time)}</span>`;
            }

            const detailsHtml = isExpanded ? matchDetailsV51(m, { showTeams: false }) : "";
            return `
                <div class="match-fixture-item${m.status==='finished'?' schedule-match-card':''}">
                    <button type="button" id="match-toggle-${esc(m.id)}" aria-expanded="${isExpanded}" aria-controls="${panelId}" onclick="toggleMatchExpand('${m.id}')" class="match-row match-fixture-toggle ${m.status === 'finished' ? 'schedule-finished-row' : ''} hover:bg-white/[0.03] transition-colors">
                        ${matchTeams(home, away, centerBadge)}
                        <span aria-hidden="true" class="match-fixture-chevron text-slate-400 transition-transform duration-200 ${isExpanded ? "rotate-180 text-brand-400" : ""}">
                            ▾
                        </span>
                    </button>
                    <div id="${panelId}" ${isExpanded?'':'hidden'}>${detailsHtml}</div>
                </div>
            `;
        }

        // 9. TAB 2: COMPACT MOBILE LEAGUE TABLE (3 MODES) + INTEGRATED PRIZE POOL
        function calculateStandings() {
            const matches = appState.matches.filter(m=>m.status==='live'||m.status==='finished')
                .map(m=>SuuV51.matchReport(appState,m));
            return SuuV51.standings(appState.teams,matches).map(row=>({...row,pts:row.points}));
        }

        function setTableMode(mode) {
            if(mode!=='detailed' && mode!=='form')return;
            activeTableMode = mode;
            renderStandingsTab();
        }

        function renderStandingsTab() {
            ["detailed", "form"].forEach(m => {
                const btn = document.getElementById(`tmode-${m}`);
                btn.setAttribute('aria-pressed',String(m===activeTableMode));
                btn.className = m === activeTableMode
                    ? "px-3 py-1.5 rounded-lg text-xs font-display font-bold transition-all bg-brand-600 text-white shadow"
                    : "px-3 py-1.5 rounded-lg text-xs font-display font-bold transition-all text-slate-400 hover:text-white";
            });

            const wrapper = document.getElementById("standingsTableWrapper");
            wrapper.dataset.mode = activeTableMode;
            const rows = calculateStandings();

            const renderRankCell = (idx) => idx === 0
                ? `<span class="rank-badge w-6 h-6 rounded-lg bg-amber-500/20 text-amber-400 border border-amber-500/40 font-mono font-bold text-xs inline-flex items-center justify-center">1</span>`
                : `<span class="font-mono font-semibold text-slate-400 text-xs">${idx + 1}</span>`;

            if (activeTableMode === "detailed") {
                // DETAILED: # | БАГ | ТГ | Х | Т | ХГ | ОГ-АГ | ГЗ | ОНОО
                wrapper.innerHTML = `
                    <table class="w-full text-left text-xs sm:text-sm">
                        <thead class="bg-[#142237] text-[10px] sm:text-[11px] font-display font-bold uppercase text-slate-400 border-b border-white/[0.08]">
                            <tr>
                                <th class="py-3 px-2.5 text-center w-8">#</th>
                                <th class="py-3 px-2.5">БАГ</th>
                                <th class="py-3 px-1.5 text-center" title="Тоглосон">ТГ</th>
                                <th class="py-3 px-1.5 text-center" title="Хожил">Х</th>
                                <th class="py-3 px-1.5 text-center" title="Тэнцээ">Т</th>
                                <th class="py-3 px-1.5 text-center" title="Хожигдол">ХГ</th>
                                <th class="py-3 px-2 text-center whitespace-nowrap">ОГ-АГ</th>
                                <th class="py-3 px-1.5 text-center">ГЗ</th>
                                <th class="py-3 px-2.5 text-center text-brand-400 font-extrabold">ОНОО</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-white/[0.06]">
                            ${rows.map((r, idx) => {
                                const gdText = r.gd > 0 ? `+${r.gd}` : `${r.gd}`;
                                const gdColor = r.gd > 0 ? "text-emerald-400" : r.gd < 0 ? "text-rose-400" : "text-slate-400";
                                return `
                                    <tr onclick="filterScheduleByTeam('${r.team.id}')" class="cursor-pointer hover:bg-white/[0.03] transition-colors">
                                        <td class="py-3.5 px-2.5 text-center">${renderRankCell(idx)}</td>
                                        <td class="py-3.5 px-2.5">
                                            <div class="flex items-center gap-2">
                                                <span class="text-base leading-none">${esc(r.team.emoji)}</span>
                                                <span class="font-display font-bold text-white text-xs sm:text-sm whitespace-nowrap">${esc(r.team.name)}</span>
                                            </div>
                                        </td>
                                        <td class="py-3.5 px-1.5 text-center font-mono">${r.played}</td>
                                        <td class="py-3.5 px-1.5 text-center font-mono text-emerald-400">${r.wins}</td>
                                        <td class="py-3.5 px-1.5 text-center font-mono text-slate-400">${r.draws}</td>
                                        <td class="py-3.5 px-1.5 text-center font-mono text-rose-400">${r.losses}</td>
                                        <td class="py-3.5 px-2 text-center font-mono text-slate-300 whitespace-nowrap">${r.gf}-${r.ga}</td>
                                        <td class="py-3.5 px-1.5 text-center font-mono font-bold ${gdColor}">${gdText}</td>
                                        <td class="py-3.5 px-2.5 text-center font-mono font-extrabold text-sm text-brand-400 bg-brand-500/[0.06]">${r.pts}</td>
                                    </tr>
                                `;
                            }).join("")}
                        </tbody>
                    </table>
                `;
            } else {
                // FORM VIEW: # | БАГ | ТГ | ОНОО | СҮҮЛИЙН 5
                wrapper.innerHTML = `
                    <table class="w-full text-left text-xs sm:text-sm">
                        <thead class="bg-[#142237] text-[10px] sm:text-[11px] font-display font-bold uppercase text-slate-400 border-b border-white/[0.08]">
                            <tr>
                                <th class="py-3 pl-2.5 pr-1 text-center w-8">#</th>
                                <th class="py-3 px-2">БАГ</th>
                                <th class="py-3 px-1.5 text-center w-8" title="Тоглосон">ТГ</th>
                                <th class="py-3 px-2 text-center w-12 text-brand-400 font-extrabold">ОНОО</th>
                                <th class="py-3 px-2.5 text-right sm:text-center">СҮҮЛИЙН 5</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-white/[0.06]">
                            ${rows.map((r, idx) => {
                                const last5 = r.form.slice(-5);
                                const padded = [...last5];
                                while (padded.length < 5) padded.push(null);

                                const badges = padded.map(res => {
                                    if (res === "W") return `<span class="w-5 h-5 sm:w-6 sm:h-6 rounded-md bg-emerald-500 text-white font-display font-extrabold text-[9px] sm:text-[10px] inline-flex items-center justify-center">Х</span>`;
                                    if (res === "D") return `<span class="w-5 h-5 sm:w-6 sm:h-6 rounded-md bg-slate-600 text-white font-display font-extrabold text-[9px] sm:text-[10px] inline-flex items-center justify-center">Т</span>`;
                                    if (res === "L") return `<span class="w-5 h-5 sm:w-6 sm:h-6 rounded-md bg-rose-500 text-white font-display font-extrabold text-[9px] sm:text-[10px] inline-flex items-center justify-center">ХГ</span>`;
                                    return `<span class="w-5 h-5 sm:w-6 sm:h-6 rounded-md border border-dashed border-white/[0.15] text-slate-500 font-mono text-[10px] inline-flex items-center justify-center">-</span>`;
                                }).join("");

                                return `
                                    <tr onclick="filterScheduleByTeam('${r.team.id}')" class="cursor-pointer hover:bg-white/[0.03] transition-colors">
                                        <td class="py-3.5 pl-2.5 pr-1 text-center">${renderRankCell(idx)}</td>
                                        <td class="py-3.5 px-2 max-w-[115px] sm:max-w-none">
                                            <div class="flex items-center gap-1.5 min-w-0">
                                                <span class="text-base leading-none shrink-0">${esc(r.team.emoji)}</span>
                                                <span class="font-display font-bold text-white text-xs sm:text-sm truncate">${esc(r.team.name)}</span>
                                            </div>
                                        </td>
                                        <td class="py-3.5 px-1.5 text-center font-mono text-slate-300">${r.played}</td>
                                        <td class="py-3.5 px-2 text-center font-mono font-extrabold text-brand-400">${r.pts}</td>
                                        <td class="py-3.5 px-2.5 text-right sm:text-center">
                                            <div class="inline-flex items-center gap-1">${badges}</div>
                                        </td>
                                    </tr>
                                `;
                            }).join("")}
                        </tbody>
                    </table>
                `;
            }

            // Render Integrated Prize Pool Cards below Standings
            const p = appState.prizes || DEFAULT_PRIZES;
            const st = appState.settings || DEFAULT_SETTINGS;
            const totalPool = Number(p.teamFeeTotal || 0) + Number(p.companySupport || 0);

            document.getElementById("prizeSummaryCards").innerHTML = `
                <div class="fotmob-card rounded-2xl p-4">
                    <div class="flex items-center justify-between mb-2">
                        <span class="text-[11px] font-display font-bold uppercase tracking-wider text-slate-400">Багуудын бооцоо</span>
                        <span class="w-8 h-8 rounded-xl bg-blue-500/15 text-blue-400 flex items-center justify-center text-sm"><i class="fa-solid fa-coins"></i></span>
                    </div>
                    <div class="text-xl sm:text-2xl font-mono font-bold text-white">${formatMNT(p.teamFeeTotal)}</div>
                    <p class="text-[11px] text-slate-400 mt-1">${esc(st.teamFeeNote)}</p>
                </div>

                <div class="fotmob-card rounded-2xl p-4">
                    <div class="flex items-center justify-between mb-2">
                        <span class="text-[11px] font-display font-bold uppercase tracking-wider text-slate-400">Байгууллагын санхүүжилт</span>
                        <span class="w-8 h-8 rounded-xl bg-brand-500/15 text-brand-400 flex items-center justify-center text-sm"><i class="fa-solid fa-building-columns"></i></span>
                    </div>
                    <div class="text-xl sm:text-2xl font-mono font-bold text-brand-400">${formatMNT(p.companySupport)}</div>
                    <p class="text-[11px] text-slate-400 mt-1">${esc(st.companySupportNote)}</p>
                </div>

                <div class="rounded-2xl p-4 bg-gradient-to-br from-brand-950/80 via-[#192940] to-amber-950/30 border border-brand-500/35">
                    <div class="flex items-center justify-between mb-2">
                        <span class="text-[11px] font-display font-bold uppercase tracking-wider text-brand-400">Нийт шагналын сан</span>
                        <span class="w-8 h-8 rounded-xl bg-amber-500/15 text-amber-400 flex items-center justify-center text-sm"><i class="fa-solid fa-trophy"></i></span>
                    </div>
                    <div class="text-xl sm:text-2xl font-mono font-extrabold text-amber-400">${formatMNT(totalPool)}</div>
                    <p class="text-[11px] text-slate-300 mt-1">${esc(st.totalPoolNote)}</p>
                </div>
            `;

            document.getElementById("prizeAwardsCards").innerHTML = `
                <div class="fotmob-card rounded-2xl p-4 border-amber-500/30 flex items-center justify-between gap-3">
                    <div class="flex items-center gap-3">
                        <div class="w-11 h-11 rounded-2xl bg-amber-500/15 text-amber-400 flex items-center justify-center text-xl shrink-0">🏆</div>
                        <div>
                            <span class="text-[10px] font-display font-bold uppercase tracking-wider text-amber-400">1-р байр</span>
                            <h4 class="font-display font-extrabold text-sm sm:text-base text-white">Лигийн аварга баг</h4>
                        </div>
                    </div>
                    <span class="font-mono font-extrabold text-lg sm:text-xl text-amber-400 whitespace-nowrap">${formatMNT(p.championPrize)}</span>
                </div>

                <div class="fotmob-card rounded-2xl p-4 border-brand-500/30 flex items-center justify-between gap-3">
                    <div class="flex items-center gap-3">
                        <div class="w-11 h-11 rounded-2xl bg-brand-500/15 text-brand-400 flex items-center justify-center text-xl shrink-0">👟</div>
                        <div>
                            <span class="text-[10px] font-display font-bold uppercase tracking-wider text-brand-400">Хувийн шагнал</span>
                            <h4 class="font-display font-extrabold text-sm sm:text-base text-white">Мэргэн бууч</h4>
                        </div>
                    </div>
                    <span class="font-mono font-extrabold text-lg sm:text-xl text-brand-400 whitespace-nowrap">${formatMNT(p.topScorerPrize)}</span>
                </div>
            `;
        }

        // 10. TAB 3: TOP SCORERS (Strictly Excludes Own Goals)
        function getScorerCounts() {
            const counts = {};
            appState.matches.forEach(m => {
                if (m.status !== "live" && m.status !== "finished") return;
                for(const row of m.backfill || []) if(row.goals) counts[row.playerId]=(counts[row.playerId]||0)+row.goals;
                (m.goals || []).forEach(g => {
                    if (!g.playerId || g.isOwnGoal === true) return;
                    const pid = String(g.playerId);
                    counts[pid] = (counts[pid] || 0) + 1;
                });
            });
            return counts;
        }

        function getAssistCounts(state=appState,includeLive=true){
            const counts={};
            for(const m of state.matches){
                if(m.status!=='finished'&&!(includeLive&&m.status==='live'))continue;
                for(const row of m.backfill || []) if(row.assists) counts[row.playerId]=(counts[row.playerId]||0)+row.assists;
                for(const g of m.goals||[]) if(!g.isOwnGoal&&g.assistPlayerId&&state.players.some(p=>p.id===g.assistPlayerId&&p.teamId===g.creditedTeamId&&p.id!==g.playerId)) counts[g.assistPlayerId]=(counts[g.assistPlayerId]||0)+1;
            }
            return counts;
        }
        function setScorerMode(mode){if(['goals','assists','total'].includes(mode)){scorerMode=mode;renderScorersTab();}}
        function renderScorersTab() {
            const container = document.getElementById("scorersListCard");
            if (!container) return;

            const query = (document.getElementById("scorerSearchInput")?.value || "").toLowerCase().trim();
            const counts = getScorerCounts(), assists=getAssistCounts();
            const modes=document.getElementById('scorerModes');if(modes)modes.innerHTML=[['goals','Гоол'],['assists','Ассист'],['total','Гоол + Ассист']].map(([v,label])=>`<button type="button" class="stat-chip ${scorerMode===v?'active':''}" aria-pressed="${scorerMode===v}" onclick="setScorerMode('${v}')">${label}</button>`).join('');
            let ranked = [...new Set([...Object.keys(counts),...Object.keys(assists)])]
                .map(pid => {const goals=counts[pid]||0,a=assists[pid]||0;
                    const player = getPlayerById(pid);
                    if (!player) return null;
                    const team = getTeamById(player.teamId);
                    return { player, team, goals, assists:a,total:goals+a };
                })
                .filter(item=>item&&item[scorerMode]>0);

            if (query) {
                ranked = ranked.filter(item =>
                    item.player.name.toLowerCase().includes(query) ||
                    item.team.name.toLowerCase().includes(query)
                );
            }

            ranked.sort((a, b) => b[scorerMode] - a[scorerMode] || b.goals-a.goals || a.player.name.localeCompare(b.player.name));

            if (ranked.length === 0) {
                container.innerHTML = `
                    <div class="py-14 px-5 text-center space-y-3">
                        <div class="w-12 h-12 rounded-2xl bg-brand-500/15 text-brand-400 flex items-center justify-center mx-auto text-xl">
                            <i class="fa-regular fa-futbol"></i>
                        </div>
                        <h3 class="font-display font-extrabold text-base text-white">
                            Одоогоор сонгосон үзүүлэлтээр бүртгэлгүй байна (0)
                        </h3>
                        <p class="text-xs text-slate-400 max-w-sm mx-auto">
                            Лигийн тоглолтууд эхлэхэд мэргэн буучдын жагсаалт энд бодит цагаар шинэчлэгдэнэ.
                        </p>
                    </div>
                `;
                return;
            }

            container.innerHTML = `
                <table class="v5-scorer-table w-full text-left text-xs sm:text-sm">
                    <thead class="bg-[#142237] text-[10px] sm:text-[11px] font-display font-bold uppercase text-slate-400 border-b border-white/[0.08]">
                        <tr>
                            <th class="py-3 px-3 text-center w-10">#</th>
                            <th class="py-3 px-3">Тамирчин</th>
                            <th class="py-3 px-3">Баг</th>
                            <th class="py-3 px-3 text-center w-16 text-brand-400 font-extrabold">${scorerMode==='assists'?'Ассист':scorerMode==='total'?'Г + А':'Гоол'}</th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-white/[0.06]">
                        ${ranked.map((item, idx) => {
                            const medal = idx === 0 ? "🥇" : idx === 1 ? "🥈" : idx === 2 ? "🥉" : `<span class="font-mono text-slate-400">#${idx + 1}</span>`;
                            return `
                                <tr class="hover:bg-white/[0.03] transition-colors">
                                    <td class="py-3.5 px-3 text-center font-bold">${medal}</td>
                                    <td class="py-3.5 px-3">
                                        <div class="flex items-center gap-1.5 flex-wrap">
                                            <span class="font-mono text-xs text-slate-400">#${esc(item.player.number)}</span>
                                            <span class="font-display font-bold ${item.player.isLeft ? "text-slate-400" : "text-white"}">${esc(item.player.name)}</span>
                                            ${item.player.isLeft ? `<span class="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/25 text-[10px] font-display font-bold">Гарсан</span>` : ""}
                                        </div>
                                    </td>
                                    <td class="py-3.5 px-3 font-display font-bold text-slate-200 v5-team-text">
                                        ${esc(item.team.emoji)} ${esc(item.team.name)}
                                    </td>
                                    <td class="py-3.5 px-3 text-center">
                                        <span class="px-2.5 py-1 rounded-xl bg-brand-500/15 text-brand-400 border border-brand-500/30 font-mono font-bold text-xs sm:text-sm">
                                            ${item[scorerMode]}
                                        </span>${scorerMode==='total'?`<div class="text-[10px] text-slate-400 mt-1">${item.goals} + ${item.assists}</div>`:''}
                                    </td>
                                </tr>
                            `;
                        }).join("")}
                    </tbody>
                </table>
            `;
        }

        // 11. TAB 4: TEAMS & PLAYERS
        function getPositionPill(pos) {
            if (pos === "Тодорхойгүй") return `<span class="text-[10px] text-slate-400">Тодорхойгүй</span>`;
            if (pos === "Хаалгач") {
                return `<span class="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 text-[10px] font-semibold">Хаалгач</span>`;
            }
            if (pos === "Хамгаалагч") {
                return `<span class="px-2 py-0.5 rounded-md bg-blue-500/15 text-blue-400 border border-blue-500/30 text-[10px] font-semibold">Хамгаалагч</span>`;
            }
            return `<span class="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-400 border border-amber-500/30 text-[10px] font-semibold">Довтлогч</span>`;
        }

        function renderTeamsTab() {
            const grid = document.getElementById("teamsGridContainer");
            if (!grid) return;

            const rosterStats = statData(appState).players;
            const legacyNotice = appState.players.some(p=>p.legacyRoster)?`<div class="news-box news-muted" style="grid-column:1/-1">Өмнөх бүртгэлийн гоол, картын мэдээлэлд нэрийг нь нягтлах шаардлагатай тоглогч байгаа тул “Шалгах:” гэж тэмдэглэж, идэвхтэй бүрэлдэхүүнээс тусгаарласан.</div>`:"";

            grid.innerHTML = legacyNotice + appState.teams.map(t => {
                const allSquad = appState.players.filter(p => p.teamId === t.id);
                const activeSquad = allSquad.filter(p => !p.isLeft);
                const leftSquad = allSquad.filter(p => p.isLeft);
                const orderedSquad = [...activeSquad.filter(p => p.isCaptain), ...activeSquad.filter(p => !p.isCaptain&&p.isViceCaptain), ...activeSquad.filter(p => !p.isCaptain&&!p.isViceCaptain), ...leftSquad];
                const byeRounds = appState.rounds
                    .filter(r => r.resting === t.id)
                    .map(r => r.title || `${r.round}-р тойрог`)
                    .join(", ");

                return `
                    <div class="fotmob-card rounded-2xl p-4 sm:p-5 flex flex-col justify-between space-y-4">
                        <div class="space-y-3.5">
                            <!-- Card Header -->
                            <div class="flex items-start justify-between gap-2 pb-3 border-b border-white/[0.08]">
                                <div class="flex items-center gap-3">
                                    <span class="text-2xl sm:text-3xl leading-none">${esc(t.emoji)}</span>
                                    <div>
                                        <h3 class="font-display font-extrabold text-base sm:text-lg text-white">${esc(t.name)}</h3>
                                        <p class="text-xs text-slate-400">Ахлагч: <strong class="text-slate-200">${esc(captainNames(t.id, appState) || "Сонгогдоогүй")}</strong></p>${activeSquad.some(p=>p.isViceCaptain)?`<p class="text-xs text-slate-400">Дэд ахлагч: <strong class="text-slate-200">${esc(activeSquad.filter(p=>p.isViceCaptain).map(p=>p.name).join(", "))}</strong></p>`:""}
                                    </div>
                                </div>
                                <span class="px-2.5 py-1 rounded-full bg-[#142237] border border-white/[0.08] text-[11px] font-mono font-semibold text-slate-300 shrink-0">
                                    ${activeSquad.length} тоглогч${leftSquad.length > 0 ? ` (+${leftSquad.length} гарсан)` : ""}
                                </span>
                            </div>

                            <!-- Squad List -->
                            <div class="space-y-1.5">
                                ${orderedSquad.map(p => {
                                    const gCount = rosterStats[p.id]?.goals || 0;
                                    return `
                                        <button type="button" data-profile-id="${esc(p.id)}" class="roster-player flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#142237] border border-white/[0.05] text-xs ${p.isLeft ? "opacity-65" : ""}" aria-label="${esc(p.name)} — профайл харах">
                                            <div class="flex items-center gap-2 min-w-0">
                                                <span class="font-mono text-[11px] text-slate-400 w-7 shrink-0">#${esc(p.number)}</span>
                                                <span class="font-semibold ${p.isLeft ? "text-slate-400 line-through" : "text-white"} truncate">${esc(p.name)}</span>
                                                ${p.isCaptain && !p.isLeft ? `<span class="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-400 font-mono font-bold text-[10px] shrink-0">C</span>` : p.isViceCaptain&&!p.isLeft?`<span class="vice-captain-label">VC</span>`:""}
                                                ${p.isLeft ? `<span class="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/25 font-display font-bold text-[10px] shrink-0">Гарсан</span>` : ""}
                                            </div>
                                            <div class="flex items-center gap-2 shrink-0">
                                                ${gCount > 0 ? `<span class="font-mono font-bold text-brand-400 text-[11px]">⚽${gCount}</span>` : ""}
                                                ${getPositionPill(p.position)}
                                                <span class="text-slate-400" aria-hidden="true">›</span>
                                            </div>
                                        </button>
                                    `;
                                }).join("")}
                            </div>
                        </div>

                        <!-- Card Footer -->
                        <div class="pt-2 border-t border-white/[0.06] flex items-center justify-between gap-2 text-xs">
                            <span class="text-slate-400">Өнжих: <strong class="text-amber-400 font-display">${esc(byeRounds || "-")}</strong></span>
                            <button type="button" onclick="filterScheduleByTeam('${t.id}')" class="font-display font-bold text-brand-400 hover:text-brand-300">
                                Хуваарь харах →
                            </button>
                        </div>
                    </div>
                `;
            }).join("");

            renderPlayerDirectory();
        }

        // V4.1: roster sorting and personal profiles, derived from saved completed matches only.
        let profilePlayerId = null;
        let profileOpener = null;
        const directoryValue = (id, fallback = 'ALL') => document.getElementById(id)?.value || fallback;
        const directoryCollator = new Intl.Collator('mn', { sensitivity:'base', numeric:true });
        const directoryCompareName = (a,b) => directoryCollator.compare(a.name,b.name) || directoryCollator.compare(a.id,b.id);
        const jerseyNumber = p => /^\d+$/.test(String(p.number)) ? Number(p.number) : Number.MAX_SAFE_INTEGER;
        const directoryTeamOrder = p => appState.teams.findIndex(t=>t.id===p.teamId);
        function resetPlayerDirectory() {
            document.getElementById('directorySearchInput').value = '';
            ['directoryTeamFilter','directoryPosFilter','directoryStatusFilter','directoryStatsFilter'].forEach(id=>document.getElementById(id).value='ALL');
            document.getElementById('directoryStatusFilter').value='active';
            document.getElementById('directorySort').value='team';
            renderPlayerDirectory();
        }
        function renderPlayerDirectory() {
            const tbody = document.getElementById('directoryTableBody');
            const countText = document.getElementById('directoryCountText');
            if (!tbody) return;
            const query = directoryValue('directorySearchInput','').toLocaleLowerCase('mn').trim();
            const pos = directoryValue('directoryPosFilter'), team = populateTeamFilter('directoryTeamFilter', appState);
            const status = directoryValue('directoryStatusFilter'), stat = directoryValue('directoryStatsFilter'), sort = directoryValue('directorySort','team');
            const data = statData(appState);
            const ps = p => data.players[p.id];
            const hatPlus = p => ps(p).hat+ps(p).poker+ps(p).five;
            const fair = p => ps(p).y+3*ps(p).r;
            const byTeam = (a,b) => directoryTeamOrder(a)-directoryTeamOrder(b) || Number(a.isLeft)-Number(b.isLeft) || Number(b.isCaptain&&!b.isLeft)-Number(a.isCaptain&&!a.isLeft) || Number(b.isViceCaptain&&!b.isLeft)-Number(a.isViceCaptain&&!a.isLeft) || jerseyNumber(a)-jerseyNumber(b) || directoryCompareName(a,b);
            const sorts = {
                team:byTeam, nameAsc:directoryCompareName, nameDesc:(a,b)=>directoryCollator.compare(b.name,a.name), number:(a,b)=>jerseyNumber(a)-jerseyNumber(b),
                goals:(a,b)=>ps(b).goals-ps(a).goals, scoringMatches:(a,b)=>ps(b).matches-ps(a).matches, hat:(a,b)=>hatPlus(b)-hatPlus(a), winner:(a,b)=>ps(b).winner-ps(a).winner,
                yellow:(a,b)=>ps(b).y-ps(a).y, red:(a,b)=>ps(b).r-ps(a).r, fair:(a,b)=>fair(a)-fair(b)
            };
            const filtered = appState.players.filter(p=>{
                const q = query.replace(/^#\s*/, '');
                const searchOk = !query || (query.startsWith('#') ? String(p.number).toLowerCase()===q : [p.name,p.number,getTeamById(p.teamId).name,p.position].some(x=>String(x).toLocaleLowerCase('mn').includes(q)));
                const statusOk = status==='ALL' || (status==='active'&&!p.isLeft) || (status==='left'&&p.isLeft) || (status==='captain'&&p.isCaptain&&!p.isLeft) || (status==='vice'&&p.isViceCaptain&&!p.isLeft);
                const st=ps(p);
                const statOk = stat==='ALL' || (stat==='scored'&&st.goals>0) || (stat==='noGoals'&&st.goals===0) || (stat==='multi'&&st.brace+hatPlus(p)>0) || (stat==='hat'&&hatPlus(p)>0) || (stat==='cards'&&st.y+st.r>0) || (stat==='red'&&st.r>0) || (stat==='own'&&st.own>0);
                return searchOk && statusOk && statOk && (pos==='ALL'||p.position===pos) && (team==='ALL'||p.teamId===team);
            }).sort((a,b)=>(sorts[sort]||byTeam)(a,b) || directoryCompareName(a,b));
            if(countText) countText.textContent=`${filtered.length} / ${appState.players.length} тоглогч · ${filtered.filter(p=>!p.isLeft).length} идэвхтэй`;
            tbody.innerHTML = filtered.length ? filtered.map(p=>{
                const st=ps(p),t=getTeamById(p.teamId);
                return `<tr class="hover:bg-white/[0.03] ${p.isLeft?'opacity-65':''}">
                    <td class="py-2.5 px-3 font-mono text-slate-400">#${esc(p.number)}</td>
                    <td class="py-2.5 px-3"><button type="button" data-profile-id="${esc(p.id)}" class="profile-link text-white" aria-label="${esc(p.name)} — профайл харах">${esc(p.name)} ${p.isCaptain&&!p.isLeft?'<span class="px-1 py-0.5 rounded bg-amber-500/20 text-amber-400 text-[10px]">C</span>':p.isViceCaptain&&!p.isLeft?'<span class="vice-captain-label">VC</span>':''} <span class="text-slate-400" aria-hidden="true">›</span></button><div class="text-[11px] text-slate-400 mt-1">${esc(t.emoji)} ${esc(t.name)} · ${esc(p.position)}${p.isLeft?' · Гарсан':''}</div></td>
                    <td class="py-2.5 px-3 text-center font-mono font-bold text-brand-400">${st.goals}</td><td class="py-2.5 px-3 text-center font-mono">${st.y}</td><td class="py-2.5 px-3 text-center font-mono">${st.r}</td></tr>`;
            }).join('') : '<tr><td colspan="5" class="p-4 text-center text-xs text-slate-400">Шүүлтүүрт тохирох тоглогч олдсонгүй.</td></tr>';
        }
        function openPlayerProfile(id, opener=null) {
            const p=getPlayerById(id); if(!p) return;
            const dlg=document.getElementById('playerProfileDialog'); if(!dlg)return;
            profilePlayerId=p.id;profileOpener=opener||document.activeElement;
            renderPlayerProfile();
            if(!dlg.open) dlg.showModal();
            dlg.scrollTop=0;
            document.getElementById('playerProfileClose')?.focus({preventScroll:true});
        }
        function closePlayerProfile() { const dlg=document.getElementById('playerProfileDialog'); if(dlg?.open)dlg.close(); }
        function renderPlayerProfile() {
            const p=getPlayerById(profilePlayerId), content=document.getElementById('playerProfileContent');
            if(!content)return;
            if(!p){content.innerHTML='<p class="profile-muted">Энэ тоглогчийн мэдээлэл олдсонгүй.</p>';return;}
            const data=statData(appState), st=data.players[p.id], team=getTeamById(p.teamId);
            const events=data.ms.map(m=>{
                const totals=m.backfill?.find(row=>row.playerId===p.id);
                const own=(m.goals||[]).filter(g=>g.playerId===p.id&&g.isOwnGoal).length;
                const goals=(m.goals||[]).filter(g=>g.playerId===p.id&&!g.isOwnGoal).length;
                const y=(m.cards||[]).filter(c=>c.playerId===p.id&&c.type==='yellow').length;
                const r=(m.cards||[]).filter(c=>c.playerId===p.id&&c.type==='red').length;
                const assists=(m.goals||[]).filter(g=>!g.isOwnGoal&&g.assistPlayerId===p.id).length;
                return {m,goals:goals+(totals?.goals||0),assists:assists+(totals?.assists||0),own,y,r};
            }).filter(e=>e.goals+e.assists+e.own+e.y+e.r>0);
            const roundCards=appState.rounds.map(r=>{
                const played=data.ms.some(m=>m.round===r.round&&(m.homeTeamId===p.teamId||m.awayTeamId===p.teamId));
                const goals=st.byRound[r.round]||0;
                const hasEvent=events.some(e=>e.m.round===r.round);
                // Not a participation record: zero means no recorded goal only.
                return `<div class="profile-round"><span class="profile-muted">${esc(r.title||`${r.round}-р тойрог`)}</span><strong>${played||hasEvent?goals:'—'}</strong><span class="profile-muted">${played||hasEvent?'гоол':'Бүртгэлгүй'}</span></div>`;
            }).join('');
            const opponentIds=appState.teams.filter(t=>t.id!==p.teamId||st.byOpponent[t.id]).map(t=>t.id);
            const opponents=opponentIds.map(id=>[id,st.byOpponent[id]||0]);
            const max=Math.max(1,...opponents.map(x=>x[1]));
            content.innerHTML=`<div class="profile-identity"><div class="profile-number">#${esc(p.number)}</div><div style="min-width:0"><h3>${esc(p.name)}</h3><p class="profile-muted">${esc(team.emoji)} ${esc(team.name)} · ${esc(p.position)}</p><p class="profile-muted">${p.isCaptain&&!p.isLeft?'👑 Багийн ахлагч · ':p.isViceCaptain&&!p.isLeft?'Дэд ахлагч · ':''}${p.legacyRoster?'Өмнөх бүртгэл — тоглогчийн нэрийг нягтлах шаардлагатай':p.isLeft?'Багаас гарсан':'Идэвхтэй тоглогч'} · ${esc(appState.settings.seasonBadge)}</p></div></div>
                ${statGrid([['Нийт гоол',st.goals],['Ассист',st.assists],['Гоол + Ассист',st.goals+st.assists],['Гоолтой тоглолт',st.matches],['Нэг тоглолтын дээд гоол',st.best],['Brace (яг 2)',st.brace],['Hat-trick (яг 3)',st.hat],['Poker (яг 4)',st.poker],['5+ гоолтой тоглолт',st.five],['Авто гоол',st.own],['Шар карт',st.y],['Улаан карт',st.r],['Fair Play торгууль',st.y+3*st.r]])}
                ${statBox('Гоолын нөлөө',statGrid([['Эхний гоол',st.first],['Тэнцүүлсэн гоол',st.equal],['Тэргүүлүүлсэн гоол',st.lead],['Шийдвэрлэх гоол',st.winner]])+'<p class="profile-muted">Гоолын дараалал бүрэн тоглолтоос тооцно. Шийдвэрлэх гоол = хожсон багийн өрсөлдөгчийн эцсийн гоолын тоо + 1 дэх гоол.</p>')}
                ${statBox('Тойрог тус бүрийн гоол',`<div class="profile-round-grid">${roundCards}</div><p class="profile-muted">0 = бүртгэгдсэн гоолгүй; — = тухайн тойрогт одоогийн багийн дууссан тоглолт болон хувийн үйл явдал бүртгэгдээгүй. Энэ нь ирцийн мэдээлэл биш.</p>`)}
                ${statBox('Өрсөлдөгч багийн эсрэг гоол',opponents.map(([id,n])=>statBar(teamText(id),n,max)).join('')||'<p class="profile-muted">Бүртгэлгүй.</p>')}
                ${statBox('Тоглолтын хувийн үйл явдлын түүх',events.length?events.slice().reverse().map(({m,goals,assists,own,y,r})=>`<div class="profile-event"><div><strong>${esc(statMatchLabel(m))}</strong><div class="profile-muted">${esc(appState.rounds.find(rd=>rd.round===m.round)?.dateLabel||'')} · ${esc(m.time)}</div></div><div class="text-right font-mono">${[goals?'⚽ '+goals:'',assists?'A: '+assists:'',own?'Авто '+own:'',y?'🟨 '+y:'',r?'🟥 '+r:''].filter(Boolean).join(' · ')}</div></div>`).join(''):'<p class="profile-muted">Дууссан тоглолтод гоол, карт бүртгэгдээгүй байна.</p>')}
                <p class="profile-muted">Зөвхөн дууссан тоглолтын бүртгэгдсэн гоол, карт. Авто гоолыг хувийн мэргэн буучийн гоолд нэмэхгүй. Бүрэн дараалалтай тоглолт: ${data.complete}/${data.ms.length}. Ассист нь зөвхөн бүртгэсэн дамжуулалтаар тооцогдоно. Ирц, минут, хаалт бүртгэдэггүй.</p>`;
        }


        // 12. AUTHENTICATION, RECOVERY & ADMIN PANEL (HASHED AUTH + CONCURRENCY LOCK + 1 MASTER SAVE)
        function switchLoginModalView(mode) {
            document.getElementById("loginFormView").classList.remove("hidden");
            document.getElementById("recoveryFormView").classList.add("hidden");
            document.getElementById("loginErrorMsg").classList.add("hidden");
            if (mode === "recovery") showToast("Contact the Google Sheet owner to reset the password.", "warning");
        }
        function updateRecoveryHintPreview() {}

        function openLoginModal() {
            if(!isAdminPage){location.assign(adminUrl());return;}
            if (currentUser) {
                openAdminModal();
                return;
            }
            switchLoginModalView("login");
            document.getElementById("loginUserField").value = "";
            document.getElementById("loginPassField").value = "";
            const modal = document.getElementById("loginModal");
            modal.classList.remove("hidden");
            modal.classList.add("flex");
            setTimeout(() => document.getElementById("loginUserField")?.focus(), 80);
        }

        function closeLoginModal() {
            const modal = document.getElementById("loginModal");
            modal.classList.add("hidden");
            modal.classList.remove("flex");
        }

        function toggleLoginPassword() {
            const field = document.getElementById("loginPassField");
            const eye = document.getElementById("loginPassEye");
            if (field.type === "password") {
                field.type = "text";
                eye.className = "fa-regular fa-eye-slash text-xs";
            } else {
                field.type = "password";
                eye.className = "fa-regular fa-eye text-xs";
            }
        }

        async function submitLogin(e) {
            e.preventDefault();
            const uname = document.getElementById("loginUserField").value.trim().toLowerCase();
            const pass = document.getElementById("loginPassField").value;
            const errBox = document.getElementById("loginErrorMsg");
            const btn = e.target.querySelector('button[type="submit"]');
            btn.disabled = true;
            try {
                const r = requireOk(await apiRequest("login", {username: uname, password: pass}));
                if (Number(r.apiVersion) !== 2) throw new Error("Apps Script V2-г Deploy хийнэ үү.");
                syncEpoch++;
                applyServerState(r.data);
                currentUser = {...r.user, token: r.token};
                try { sessionStorage.setItem(SESSION_AUTH_KEY, JSON.stringify({token:r.token})); } catch (_) {}
                setConnectionIndicator(true);
                closeLoginModal();
                openAdminModal(requestedAdminMatch());
            } catch (err) {
                errBox.textContent = err.message || "Login failed";
                errBox.classList.remove("hidden");
            } finally { btn.disabled = false; document.getElementById("loginPassField").value = ""; }
        }
        async function submitPasswordRecovery(e) { e.preventDefault(); switchLoginModalView("recovery"); }

        function logoutAdmin(confirmed=false) {
            if (saving || newsBusy || timerBusy || mediaSaving) return;
            if(!confirmed && (hasUnsavedChanges || goalEdit || goalForm || cardForm || newsDirty || mediaDirty)){
                askConfirmation('Хадгалаагүй өөрчлөлт байна','Өөрчлөлтөө хадгалалгүйгээр гарах уу?',
                    'Хадгалахгүй гарах',()=>logoutAdmin(true));
                return;
            }
            resetNewsAdmin();
            resetMediaAdmin();
            publishEditorLock(false);
            if(currentUser)apiRequest('logout').catch(()=>{});
            clearInterval(editorLockInterval);
            editorLockInterval=null;
            currentUser=null;
            void management?.then(ui=>ui.clearActivity());
            adminDraft=null;
            draftBaseSnapshot=null;
            pendingSave=null;
            goalEdit=null;goalForm=null;cardForm=null;
            conflictArchiveCache=[];
            markDraftDirty(false);
            sessionStorage.removeItem(SESSION_AUTH_KEY);
            const modal=document.getElementById('adminModal');
            modal.classList.add('hidden');
            modal.classList.remove('flex');
            openLoginModal();
            showToast('Системээс гарлаа','warning');
        }

        function markDraftDirty(isDirty) {
            hasUnsavedChanges = Boolean(isDirty);
            const badge = document.getElementById("unsavedIndicator");
            if (badge) badge.classList.toggle("hidden", !(hasUnsavedChanges || newsDirty));
            const state=document.getElementById('adminSaveState');
            if(state)state.textContent=hasUnsavedChanges?'Хадгалаагүй өөрчлөлт байна':
                synced?'Серверийн хувилбар '+appState.revision:'';
        }

        function openAdminForMatch(matchId) {
            activeAdminSubTab = "match";
            openAdminModal(matchId);
        }

        function openAdminModal(targetMatchId = null) {
            if(!isAdminPage){location.assign(adminUrl(targetMatchId));return;}
            if (saving) return;
            if (!currentUser) {
                openLoginModal();
                return;
            }

            if (adminDraft && !document.getElementById("adminModal").classList.contains("hidden")) {
                if (targetMatchId) { populateAdminMatchSelectors(targetMatchId); switchAdminSubTab("match"); }
                return;
            }
            pendingSave = null; lastConflictSignature = ""; goalEdit = null; goalForm=null;
            adminOpenRound=undefined;
            document.getElementById('admRoundFilter').selectedIndex=-1;
            // Clone appState into adminDraft and store baseline for concurrent edit comparison
            adminDraft = JSON.parse(JSON.stringify(appState));
            draftBaseSnapshot = JSON.parse(JSON.stringify(appState));
            draftBaseRevision = Number(appState.revision || 0);
            draftRawState=latestRawState;
            markDraftDirty(false);

            const isSuper = currentUser.role === "superadmin";
            const roleBadge = document.getElementById("adminRoleBadge");
            roleBadge.className = isSuper
                ? "text-[10px] font-display font-bold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-400 border border-amber-500/35"
                : "text-[10px] font-display font-bold px-2 py-0.5 rounded-full bg-brand-500/20 text-brand-400 border border-brand-500/35";
            roleBadge.textContent = {superadmin:'SUPER ADMIN',scoreadmin:'ОНООНЫ АДМИН',captain:'БАГИЙН АХЛАГЧ',mediaadmin:'МЭДЭЭНИЙ АДМИН'}[currentUser.role]||'';
            document.getElementById("adminSubLabel").textContent = `${currentUser.displayName} (@${currentUser.username})`;

            if(!isSuper)activeAdminSubTab={scoreadmin:'match',captain:'captain',mediaadmin:'news'}[currentUser.role]||'dashboard';
            else if(targetMatchId)activeAdminSubTab='match';

            const addRoundBtn = document.getElementById("admAddRoundBtn");
            if (addRoundBtn) addRoundBtn.classList.toggle("hidden", !isSuper);

            renderAdminSubTabs();
            populateAdminMatchSelectors(targetMatchId);
            refreshOpenAdminViews();
            switchAdminSubTab(activeAdminSubTab);

            publishEditorLock(true);
            if (editorLockInterval) clearInterval(editorLockInterval);
            if(isSuper||currentUser.role==='scoreadmin')editorLockInterval = setInterval(() => publishEditorLock(true), 45000);

            const modal = document.getElementById("adminModal");
            modal.classList.remove("hidden");
            modal.classList.add("flex");
        }

        function requestCloseAdminModal() {
            if (saving || newsBusy || timerBusy || mediaSaving) return;
            const closeNow = () => {
                publishEditorLock(false);
                if (editorLockInterval) {
                    clearInterval(editorLockInterval);
                    editorLockInterval = null;
                }
                adminDraft = null;
                draftBaseSnapshot = null;
                goalEdit = null; goalForm=null;
                resetNewsAdmin();
                resetMediaAdmin();
                markDraftDirty(false);
                const modal = document.getElementById("adminModal");
                modal.classList.add("hidden");
                modal.classList.remove("flex");
            };

            if (hasUnsavedChanges || goalEdit || goalForm || newsDirty || mediaDirty) {
                askConfirmation(
                    "Хадгалаагүй өөрчлөлт байна!",
                    "Та өөрчлөлтөө хадгалалгүйгээр гарах уу? Хадгалах бол 'Буцах' дараад 'Хадгалах' товчийг дарна уу.",
                    "Хадгалахгүй гарах",
                    closeNow
                );
            } else {
                closeNow();
            }
        }

        function adminCanOpen(id) {
            if(!currentUser)return false;
            if(id==='captain')return !!currentUser.captainTeam;
            if(currentUser.role==='superadmin')return true;
            return currentUser.role==='scoreadmin'&&['dashboard','match'].includes(id)||
                canManageNews()&&id==='news';
        }
        function renderAdminDashboard() {
            const summary=document.getElementById('adminDashboardSummary');
            if(!summary || !currentUser)return;
            const matches=appState.matches;
            summary.innerHTML=statGrid([
                ['Явагдаж буй тоглолт',matches.filter(item=>item.status==='live').length],
                ['Дууссан тоглолт',matches.filter(item=>item.status==='finished').length],
                ['Товлогдсон тоглолт',matches.filter(item=>item.status==='upcoming').length]
            ]);
        }

        function renderAdminSubTabs() {
            const isSuper = currentUser?.role === "superadmin";
            const items = ADMIN_NAV.filter(it=>adminCanOpen(it.id));
            const settings = isSuper && adminDraft ? adminDraft.settings : appState.settings;

            const bar = document.getElementById("adminSubTabs");
            const current = document.getElementById("adminMobileCurrent");
            const currentItem = items.find(it=>it.id===activeAdminSubTab) || items[0];
            const scrollLeft=bar.scrollLeft;
            if(current && currentItem) current.textContent=navLabel(settings,currentItem);
            bar.innerHTML = items.map(it => {
                const active = activeAdminSubTab === it.id;
                return `
                    <button type="button" onclick="switchAdminSubTab('${it.id}')" aria-current="${active?'page':'false'}" class="px-3.5 py-2 rounded-xl transition-all ${
                        active
                            ? "bg-brand-500/15 text-brand-400 border border-brand-500/35"
                            : "text-slate-400 hover:text-white border border-transparent"
                    }">
                        <span class="nav-icon" aria-hidden="true">${it.icon}</span><span class="nav-label">${esc(navLabel(settings,it))}</span>
                    </button>
                `;
            }).join("");
            bar.scrollLeft=scrollLeft;
        }

        function switchAdminSubTab(subId) {
            if(!currentUser||newsBusy||saving||mediaSaving||timerBusy)return;
            if(!ADMIN_NAV.some(it=>it.id===subId))return;
            if(!adminCanOpen(subId))return;
            if ((goalEdit || goalForm || cardForm) && subId !== "match") { showToast("Гоолын засвараа баталгаажуулах эсвэл болих товч дарна уу.", "warning"); return; }
            setMobileMenu('admin',false);
            activeAdminSubTab = subId;
            renderAdminSubTabs();
            ADMIN_NAV.forEach(({id})=>document.getElementById(`aview-${id}`).classList.toggle('hidden',id!==subId));
            const traffic = document.getElementById('trafficAdminContent');
            traffic.hidden = currentUser.role !== 'superadmin';
            if (subId === 'dashboard') {
                renderAdminDashboard();
                document.getElementById('abConflictNotice').hidden=traffic.hidden;
                if (!traffic.hidden) {
                    document.getElementById('dashboardTraffic').append(traffic);
                    loadTrafficReport();
                    void management?.then(ui=>ui.summary());
                }
            }
            if(subId==='guidelines')loadGuidelines();
            if (subId === "match") { populateAdminMatchSelectors(); }
            if (subId === "schedule") { renderAdminScheduleEditor(); }
            if(subId==='news'){renderNewsAdmin();if(!newsEditorOpen)loadNewsAdmin(true);}
            if(subId==='captain')void management?.then(ui=>ui.roster());
            if(subId==='admins')void management?.then(ui=>{ui.accounts();ui.refreshActivity();});
            if(subId==='media'){renderMediaAdmin();loadMediaAdmin();}
            if (subId === 'traffic') {
                document.getElementById('aview-traffic').append(traffic);
                loadTrafficReport();
            }
            updateNewsSaveLabel();
            if(['captain','admins'].includes(subId))document.getElementById('masterSaveBtn').disabled=true;
            if (subId === "texts" && currentUser?.role === "superadmin" && document.getElementById('admConflictArchive')?.open) {
                loadConflictArchive();
            }
        }

        function refreshOpenAdminViews() {
            if (!adminDraft) return;
            renderAdminSubTabs();
            renderAdminMatchEditor();
            renderAdminScheduleEditor();
            if (currentUser?.role === "superadmin") {
                renderAdminRosterEditor();
                renderAdminTextsEditor();
                renderAdminSystemEditor();
            }
        }

        // 13. ADMIN VIEW 1: SEQUENTIAL GOAL TRACKER & MATCH EDITOR
        function populateAdminMatchSelectors(preferredMatchId = null) {
            if (!adminDraft) return;
            const rSel = document.getElementById("admRoundFilter");
            const mSel = document.getElementById("admMatchSelect");

            let roundFilterVal = rSel.value;
            if (preferredMatchId) {
                const found = adminDraft.matches.find(m => m.id === preferredMatchId);
                if (found) roundFilterVal = String(found.round);
            }
            if(!adminDraft.rounds.some(round=>String(round.round)===roundFilterVal)){
                const entries=buildHomeScheduleEntries(adminDraft.rounds,adminDraft.matches,'ALL',null,todayISO());
                roundFilterVal=String(preferredRound(entries)?.round.round ?? '');
            }

            rSel.innerHTML = adminDraft.rounds.map(r => {
                const group=adminDraft.matches.filter(m=>m.round===r.round);
                const done=group.filter(m=>m.status==='finished').length;
                const mark=group.length&&done===group.length?'✓ ':done?done+'/'+group.length+' · ':'';
                return `<option value="${r.round}">${mark}${esc(r.title || `${r.round}-р тойрог`)} (${esc(r.dateLabel)})</option>`;
            }).join("");
            rSel.value = roundFilterVal;

            populateAdminMatchesList(preferredMatchId || mSel.value);
        }

        function keepPendingMatchForm() {
            const matchId=goalForm?.matchId || cardForm?.matchId;
            if(!matchId)return false;
            const match=adminDraft.matches.find(item=>item.id===matchId);
            if(!match)return false;
            document.getElementById('admRoundFilter').value=String(match.round);
            document.getElementById('admMatchSelect').value=matchId;
            showToast('Үйл явдлын засвараа эхлээд баталгаажуулах эсвэл болих товч дарна уу.','warning');
            return true;
        }

        function onAdminRoundFilterChange() {
            if(!keepPendingMatchForm())populateAdminMatchesList();
        }

        function changeAdminMatch() {
            if(keepPendingMatchForm())return;
            goalBuilderOwnGoal=false;
            renderAdminMatchEditor();
        }

        function populateAdminMatchesList(preferredMatchId = null) {
            if (!adminDraft) return;
            const rVal = document.getElementById("admRoundFilter").value;
            const mSel = document.getElementById("admMatchSelect");

            const priority={live:0,upcoming:1,postponed:2,finished:3};
            const list=adminDraft.matches.filter(m=>String(m.round)===rVal)
                .sort((a,b)=>priority[a.status]-priority[b.status] || a.time.localeCompare(b.time));

            if (list.length === 0) {
                mSel.innerHTML = `<option value="">Энэ тойрогт тоглолт алга</option>`;
                document.getElementById("admMatchEditorContainer").innerHTML = `
                    <div class="fotmob-card rounded-2xl p-6 text-center text-xs text-slate-400">
                        Энэ тойрогт бүртгэгдсэн тоглолт алга. "Хуваарь & Тойрог" хэсгээс тоглолт нэмнэ үү.
                    </div>
                `;
                return;
            }

            mSel.innerHTML = list.map(m => {
                const h = getTeamById(m.homeTeamId, adminDraft);
                const a = getTeamById(m.awayTeamId, adminDraft);
                const statusTag = m.status === "live"
                    ? `[LIVE ${m.homeScore}:${m.awayScore}]`
                    : m.status === "finished"
                        ? `✓ [FT ${m.homeScore}:${m.awayScore}]${matchLocked(m)?' 🔒':''}`
                        : m.status === "postponed" ? "[Хойшилсон]" : `[${m.time}]`;
                return `<option value="${m.id}">${m.round}-р тойрог • ${esc(h.emoji)} ${esc(h.name)} vs ${esc(a.emoji)} ${esc(a.name)} ${statusTag}</option>`;
            }).join("");

            if (preferredMatchId && list.some(m => m.id === preferredMatchId)) {
                mSel.value = preferredMatchId;
            }

            const currentMatch = getDraftMatch();
            if (currentMatch && goalForm?.matchId !== currentMatch.id) {
                goalForm=null; goalEdit=null;
                goalBuilderTeamId = currentMatch.homeTeamId;
                goalBuilderOwnGoal = false;
            }
            renderAdminMatchEditor();
        }

        function getDraftMatch() {
            if (!adminDraft) return null;
            const id = document.getElementById("admMatchSelect")?.value;
            return adminDraft.matches.find(m => m.id === id) || null;
        }

        function recalcDraftMatchScore(m) {
            if(m.backfill)return;
            if (m.status === "upcoming") {
                m.homeScore = 0;
                m.awayScore = 0;
                return;
            }
            m.homeScore = (m.goals || []).filter(g => g.creditedTeamId === m.homeTeamId).length;
            m.awayScore = (m.goals || []).filter(g => g.creditedTeamId === m.awayTeamId).length;
        }

        function canBackfillMatch(m) {
            return serverBackfill && currentUser?.role==='superadmin' &&
                (Array.isArray(m.backfill) || (m.status==='upcoming' && !m.clock && !m.goals.length && !m.cards.length));
        }

        function openBackfillMatch() {
            const m=getDraftMatch();
            if(!m || !canBackfillMatch(m) || m.backfill || goalForm || cardForm)return;
            m.backfill=[];
            m.status='finished';
            markDraftDirty(true);
            renderAdminMatchEditor();
        }

        function updateBackfillMatch(field,value,playerId) {
            const m=getDraftMatch(), number=Number(value);
            if(!m?.backfill || !canBackfillMatch(m) || !Number.isInteger(number) || number<0 || number>999)return;
            if(playerId) {
                const player=getPlayerById(playerId,adminDraft);
                if(!player || ![m.homeTeamId,m.awayTeamId].includes(player.teamId) || !['goals','assists'].includes(field))return;
                const row=m.backfill.find(r=>r.playerId===playerId) || {playerId,goals:0,assists:0};
                row[field]=number;
                m.backfill=m.backfill.filter(r=>r.playerId!==playerId);
                if(row.goals||row.assists)m.backfill.push(row);
                m.backfill.sort((a,b)=>a.playerId.localeCompare(b.playerId));
            } else if(['homeScore','awayScore'].includes(field)) {
                m[field]=number;
                document.getElementById('admScoreDisplay').textContent=`${m.homeScore} : ${m.awayScore}`;
            } else return;
            markDraftDirty(true);
        }

        function backfillEditor(m, home, away, players) {
            const input=(label,field,value,playerId='')=>`<label class="flex gap-2 items-center">${esc(label)}<input class="news-field" type="number" min="0" max="999" step="1" value="${value}"
                onchange="updateBackfillMatch('${field}',this.value,'${esc(playerId)}')"></label>`;
            const rows=players.map(p=>{
                const row=m.backfill.find(r=>r.playerId===p.id);
                return `<li class="flex flex-wrap items-center gap-2">${esc(p.name)} ${input('Гоол','goals',row?.goals||0,p.id)} ${input('Ассист','assists',row?.assists||0,p.id)}</li>`;
            }).join('');
            return `<div class="news-box space-y-2"><h4>Тоглолт нөхөж бүртгэх</h4>
                <p>Эцсийн оноо болон баталгаатай хувийн дүнг оруулна. Гоолын дараалал үүсэхгүй.</p>
                <div class="flex flex-wrap gap-2">${input(home.name,'homeScore',m.homeScore)} ${input(away.name,'awayScore',m.awayScore)}</div>
                <ul class="space-y-2">${rows}</ul></div>`;
        }

        function renderAdminMatchEditor() {
            const container = document.getElementById("admMatchEditorContainer");
            const m = getDraftMatch();
            if (!container || !m) return;
            if(cardForm?.matchId!==m.id)cardForm=null;
            if(matchLocked(m)){
                goalEdit=null;goalForm=null;cardForm=null;
                container.innerHTML='<p id="v51ScoreDeadline" data-locked="true" class="news-box">🔒 Зөвхөн харах · 12 цагийн засварын эрх хаагдсан эсвэл FT цаг бүртгэлгүй.</p>'+matchDetailsV51(m);
                return;
            }
            if (goalEdit && (goalEdit.matchId !== m.id || !m.goals.some(g=>g.id===goalEdit.goalId))) {goalEdit=null;goalForm=null;}

            if (goalBuilderTeamId !== m.homeTeamId && goalBuilderTeamId !== m.awayTeamId) {
                goalBuilderTeamId = m.homeTeamId;
            }

            const home = getTeamById(m.homeTeamId, adminDraft);
            const away = getTeamById(m.awayTeamId, adminDraft);

            if(goalForm && goalForm.matchId!==m.id){goalForm=null;goalEdit=null;}
            const allMatchPlayers = adminDraft.players.filter(p => !p.isLeft && (p.teamId === m.homeTeamId || p.teamId === m.awayTeamId));
            let runH=0,runA=0;
            const orderedGoalsHtml=(m.goals||[]).map((g,idx)=>{
                if(g.creditedTeamId===m.homeTeamId)runH++;else runA++;
                const t=getTeamById(g.creditedTeamId,adminDraft), p=getPlayerById(g.playerId,adminDraft), a=getPlayerById(g.assistPlayerId,adminDraft);
                return `<div class="v5-goal-row"><span class="text-slate-400 font-mono text-xs">${idx+1}.</span><span class="v5-goal-score text-xs">${runH}:${runA}</span><div class="v5-goal-player text-xs"><strong class="text-white">${esc(t.emoji)} ${esc(p?.name||'Тоглогч')}${g.isOwnGoal?' (АГ)':''}</strong><div class="v5-goal-assist">${g.isOwnGoal?'Авто гоол':`A: ${esc(a?.name||(g.assistPlayerId===null?'Ассистгүй':'Бүртгээгүй'))}`}</div></div><button type="button" class="rounded-lg bg-brand-500/15 text-brand-400" onclick="editSequentialGoal(${idx})" aria-label="${idx+1}-р гоол засах" title="Засах">✎</button><button type="button" class="rounded-lg bg-rose-500/15 text-rose-400" onclick="deleteSequentialGoal(${idx})" aria-label="${idx+1}-р гоол устгах" title="Устгах">✕</button></div>`;
            }).join('');
            let formHtml='';
            if(goalForm){
                const poolTeamId=goalBuilderOwnGoal?(goalBuilderTeamId===m.homeTeamId?m.awayTeamId:m.homeTeamId):goalBuilderTeamId;
                const pool=adminDraft.players.filter(p=>p.teamId===poolTeamId&&(!p.isLeft||p.id===goalEdit?.playerId));
                if(!pool.some(p=>p.id===goalForm.playerId))goalForm.playerId='';
                const assistPool=adminDraft.players.filter(p=>p.teamId===goalBuilderTeamId&&p.id!==goalForm.playerId&&(!p.isLeft||p.id===goalForm.assist));
                const specialAssist = goalForm.assist === ':none' ||
                    (serverGoalTypeVersion === 1 && [':penalty', ':freekick'].includes(goalForm.assist));
                if (goalForm.assist && !specialAssist && !assistPool.some(p => p.id === goalForm.assist)) {
                    goalForm.assist = '';
                    goalForm.assistChanged = true;
                }
                formHtml=`<div class="v5-goal-form" id="v5GoalForm"><div class="flex justify-between items-center"><strong class="text-brand-400 text-sm">${goalEdit?'Гоол засах':(m.goals.length+1)+'-р гоол нэмэх'}</strong><button type="button" onclick="cancelGoalEdit()" class="text-slate-400 px-2" aria-label="Болих">✕</button></div>
                <label>Гоол нэмэгдэх баг</label><div class="grid grid-cols-2 gap-2">${[home,away].map(t=>`<button type="button" onclick="setGoalBuilderTeam('${t.id}')" class="rounded-xl border px-2 text-xs font-bold ${goalBuilderTeamId===t.id?'bg-brand-500/20 text-brand-400 border-brand-500':'bg-[#142237] border-white/[0.08] text-slate-300'}">${esc(t.emoji)} ${esc(t.name)}</button>`).join('')}</div>
                <label for="goalBuilderPlayerSelect">⚽ Гоол оруулсан тоглогч</label><select id="goalBuilderPlayerSelect" class="v5-select" onchange="setGoalBuilderPlayer(this.value)"><option value="">Тоглогч сонгох</option>${pool.map(p=>`<option value="${esc(p.id)}" ${p.id===goalForm.playerId?'selected':''}>#${esc(p.number)} ${esc(p.name)}</option>`).join('')}</select>
                <label for="goalBuilderAssistSelect">Ассист &amp; Гоолийн төрөл</label><select id="goalBuilderAssistSelect" class="v5-select" onchange="setGoalBuilderAssist(this.value)" ${goalBuilderOwnGoal||serverAssistVersion!==1?'disabled':''}><option value="" ${goalForm.assist===''?'selected':''}>Бүртгээгүй</option><option value=":none" ${goalForm.assist===':none'?'selected':''}>Ассистгүй</option>${serverGoalTypeVersion===1 ?
                `<option value=":penalty" ${goalForm.assist===':penalty'?'selected':''}>Penalty</option><option value=":freekick" ${goalForm.assist===':freekick'?'selected':''}>Freekick</option>` : ''}${assistPool.map(p=>`<option value="${esc(p.id)}" ${p.id===goalForm.assist?'selected':''}>#${esc(p.number)} ${esc(p.name)}</option>`).join('')}</select>
                ${serverAssistVersion!==1?'<p class="text-xs text-amber-400">Ассистын бүртгэлийг идэвхжүүлэхэд Code.gs V2.8 Deploy хийнэ үү.</p>':''}
                <label class="flex items-center gap-2"><input type="checkbox" ${goalBuilderOwnGoal?'checked':''} onchange="setGoalBuilderOwnGoal(this.checked)"> Авто гоол</label>
                ${eventTimeFields(goalForm,m,'goal')}
                ${goalEdit?`<label for="goalBuilderOrder">Гоолын дараалал</label><select id="goalBuilderOrder" class="v5-select" onchange="setGoalBuilderOrder(this.value)">${m.goals.map((g,i)=>`<option value="${i}" ${i===goalForm.position?'selected':''}>${i+1}-р гоол</option>`).join('')}</select>`:''}
                <div class="flex gap-2"><button type="button" onclick="appendSequentialGoal()" class="flex-1 rounded-xl bg-brand-600 text-white font-bold px-3 py-2 text-xs">${goalEdit?'Засварыг баталгаажуулах':'+ Бүртгэх'}</button><button type="button" onclick="cancelGoalEdit()" class="rounded-xl border border-white/[0.1] text-slate-300 px-3 text-xs">Болих</button></div></div>`;
            }
            container.innerHTML=`
                <div class="fotmob-card rounded-2xl p-3 space-y-3">
                    <div class="score-grid text-center items-center">
                        <div><div class="text-2xl">${esc(home.emoji)}</div><div class="font-display font-bold text-xs text-white">${esc(home.name)}</div></div>
                        <div><span class="text-[10px] text-slate-400">НИЙТ ГООЛ</span><div id="admScoreDisplay" class="px-3 py-1.5 rounded-xl bg-[#0b1525] border border-brand-500/35 font-mono font-extrabold text-xl text-brand-400 whitespace-nowrap">${m.homeScore} : ${m.awayScore}</div></div>
                        <div><div class="text-2xl">${esc(away.emoji)}</div><div class="font-display font-bold text-xs text-white">${esc(away.name)}</div></div>
                    </div>
                    ${m.backfill?'':timerPanel(m)}
                    ${canBackfillMatch(m)&&!m.backfill&&!goalForm&&!cardForm?'<button type="button" class="news-button" onclick="openBackfillMatch()">Тоглолт нөхөж бүртгэх</button>':''}
                    ${currentUser?.role==='scoreadmin'&&m.finishedAt?'<p id="v51ScoreDeadline" class="v51-warning"></p>':''}
                    <div class="match-status-editor"><label for="admMatchStatus" class="block text-xs font-bold text-slate-300 mb-1">Тоглолтын статус</label><select id="admMatchStatus" class="v5-select" onchange="setAdminMatchStatus(this.value)" ${m.backfill||hasStartedMatchClock(m)?'disabled':''}>${matchStatusOptions(m)}</select></div>
                    ${m.status==='postponed'?'<p class="text-xs text-amber-400">Хойшилсон тоглолтын гоол, карт хадгалагдана.</p>':''}
                    ${!m.goals.length&&(m.homeScore||m.awayScore)?'<p class="text-xs text-amber-400">Өмнөх нийт оноог хадгалж байна.</p>':''}
                </div>
                ${m.backfill?backfillEditor(m,home,away,allMatchPlayers):`<div class="fotmob-card rounded-2xl p-3 space-y-3">
                    <div class="flex items-center justify-between gap-2"><h4 class="font-display font-extrabold text-sm text-white">⚽ Гоол & Ассист (${m.goals.length})</h4><span class="text-xs text-slate-400">${m.goals.filter(g=>!g.isOwnGoal&&g.assistPlayerId).length} ассист</span></div>
                    ${goalForm?formHtml:'<button type="button" onclick="openGoalForm()" class="w-full rounded-xl bg-brand-600 text-white py-3 text-sm font-bold">+ Гоол нэмэх</button>'}
                    <div class="v5-goal-list">${orderedGoalsHtml||'<p class="text-center py-4 text-xs text-slate-400">Гоол бүртгэгдээгүй байна.</p>'}</div>
                </div>`}
                <!-- Fair Play Yellow / Red Cards Section -->
                <div class="fotmob-card rounded-2xl p-4 space-y-3">
                    <div class="text-xs font-display font-extrabold text-white">🟨🟥 Шар / Улаан карт бүртгэх</div>
                    <div class="flex flex-col sm:flex-row gap-2">
                        <select id="cardBuilderPlayerSelect" class="flex-1 bg-[#142237] border border-white/[0.1] rounded-xl px-3 py-2 text-xs text-white">
                            ${allMatchPlayers.map(p => {
                                const t = getTeamById(p.teamId, adminDraft);
                                return `<option value="${p.id}">${esc(t.emoji)} #${esc(p.number)} ${esc(p.name)}</option>`;
                            }).join("")}
                        </select>
                        <select id="cardBuilderTypeSelect" class="bg-[#142237] border border-white/[0.1] rounded-xl px-3 py-2 text-xs font-bold text-white">
                            <option value="yellow">🟨 Шар карт</option>
                            <option value="red">🟥 Улаан карт</option>
                        </select>
                        <button type="button" onclick="showMatchCardForm()" class="px-3.5 py-2 rounded-xl bg-[#142237] hover:bg-slate-800 border border-white/[0.1] text-amber-400 font-display font-bold text-xs whitespace-nowrap">
                            + Карт нэмэх
                        </button>
                    </div>

                    ${cardForm?`<div class="v5-goal-form"><label>Карт авсан тоглогч <select class="news-field" onchange="setMatchEventTime('card','playerId',this.value)">
                    ${adminDraft.players.filter(p=>p.id===cardForm.playerId||allMatchPlayers.some(a=>a.id===p.id)).map(p=>`<option value="${esc(p.id)}" ${p.id===cardForm.playerId?'selected':''}>${esc(p.name)}</option>`).join('')}
                    </select></label><label>Картын төрөл <select class="news-field" onchange="setMatchEventTime('card','type',this.value)">
                    <option value="yellow" ${cardForm.type==='yellow'?'selected':''}>🟨 Шар</option><option value="red" ${cardForm.type==='red'?'selected':''}>🟥 Улаан</option></select></label>
                    ${eventTimeFields(cardForm,m,'card')}<div class="news-actions"><button type="button" class="news-button" onclick="appendMatchCard()">Карт батлах</button><button type="button" class="news-button" onclick="closeMatchCardForm()">Болих</button></div></div>`:''}
                    ${(m.cards || []).length > 0 ? `
                        <div class="flex flex-wrap gap-2 pt-1">
                            ${m.cards.map((c, idx) => {
                                const t = getTeamById(c.teamId, adminDraft);
                                const p = getPlayerById(c.playerId, adminDraft);
                                return `
                                    <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#142237] border border-white/[0.08] text-xs">
                                        <span>${c.type === "red" ? "🟥" : "🟨"}</span>
                                        <span>${esc(t.emoji)} ${p ? `#${esc(p.number)} ${esc(p.name)}` : "Тоглогч"}</span>
                                        ${c.elapsedSeconds!=null?esc(SuuV51.clockText(c.elapsedSeconds)):''}
                                        <button type="button" class="news-button" onclick="editMatchCard(${idx})">Засах</button>
                                        <button type="button" onclick="deleteMatchCard(${idx})" class="text-rose-400 hover:text-rose-300 ml-1">✕</button>
                                    </span>
                                `;
                            }).join("")}
                        </div>
                    ` : ""}
                </div>
            `;
            tickMatchClock();
        }

        function openGoalForm(){
            const m=getDraftMatch();if(!m||matchLocked(m))return;
            goalEdit=null;goalBuilderTeamId=m.homeTeamId;goalBuilderOwnGoal=false;
            goalForm={matchId:m.id,playerId:'',assist:'',position:m.goals.length,...captureEventTime(m)};renderAdminMatchEditor();
        }
        function editSequentialGoal(idx) {
            const m=getDraftMatch(),g=m?.goals[idx];if(!g)return;
            goalEdit={matchId:m.id,goalId:g.id,playerId:g.playerId};goalBuilderTeamId=g.creditedTeamId;goalBuilderOwnGoal=!!g.isOwnGoal;
            goalForm={matchId:m.id,playerId:g.playerId,assist:['penalty','freekick'].includes(g.goalType)?':'+g.goalType:g.assistPlayerId===null?':none':g.assistPlayerId||'',position:idx,
                goalType:g.goalType,assistChanged:false,...preserveEventTime(g)};
            renderAdminMatchEditor();document.getElementById('v5GoalForm')?.scrollIntoView({block:'nearest',behavior:'smooth'});
        }
        function cancelGoalEdit(){goalEdit=null;goalForm=null;goalBuilderOwnGoal=false;renderAdminMatchEditor();}
        function setGoalBuilderTeam(teamId){if(!goalForm||goalBuilderTeamId===teamId)return;goalBuilderTeamId=teamId;goalForm.playerId='';setGoalBuilderAssist('');renderAdminMatchEditor();}
        function setGoalBuilderOwnGoal(checked){if(!goalForm)return;goalBuilderOwnGoal=!!checked;goalForm.playerId='';setGoalBuilderAssist('');renderAdminMatchEditor();}
        function setGoalBuilderPlayer(value){if(!goalForm)return;goalForm.playerId=value;if(goalForm.assist===value)setGoalBuilderAssist('');renderAdminMatchEditor();}
        function setGoalBuilderAssist(value){
            if(goalForm){goalForm.assist=value;goalForm.assistChanged=true;}
        }
        function setGoalBuilderOrder(value){if(goalForm)goalForm.position=Number(value);}

        function applySafeTeamSwapOrReplace(m, field, newTeamId) {
            const otherField = field === "homeTeamId" ? "awayTeamId" : "homeTeamId";
            const oldTeamId = m[field];
            const otherTeamId = m[otherField];

            if (newTeamId === oldTeamId) return true;

            // Case 1: Swapping Home & Away teams — goals/cards still belong to the two playing teams!
            if (newTeamId === otherTeamId) {
                m[field] = newTeamId;
                m[otherField] = oldTeamId;
                if (m.goals.length || m.status === "upcoming") recalcDraftMatchScore(m);
                else [m.homeScore, m.awayScore] = [m.awayScore, m.homeScore];
                showToast("Багуудын байрыг солилцлоо (давхцлаас сэргийлэв)", "warning");
                return true;
            }

            // Case 2: Replacing a team with a 3rd team — block if goals/cards exist for the replaced team
            const hasGoalsForOld = (m.goals || []).some(g => g.creditedTeamId === oldTeamId);
            const hasCardsForOld = (m.cards || []).some(c => c.teamId === oldTeamId);
            const hasOwnGoalsForOld = (m.goals || []).some(g => {
                if (!g.isOwnGoal) return false;
                const p = getPlayerById(g.playerId, adminDraft);
                return p && p.teamId === oldTeamId;
            });

            const legacyScore = m.goals.length === 0 && (field === "homeTeamId" ? m.homeScore : m.awayScore) > 0;
            if (hasGoalsForOld || hasCardsForOld || hasOwnGoalsForOld || legacyScore) {
                showToast("Энэ багийн гоол эсвэл карт бүртгэгдсэн тул эхлээд тэдгээрийг устгана уу!", "error");
                return false;
            }

            m[field] = newTeamId;
            if (m.goals.length || m.status === "upcoming") recalcDraftMatchScore(m);
            return true;
        }

        function matchStatusOptions(m) {
            return [['upcoming','🕒 Товлогдсон'],['live','🔴 Явагдаж байна (LIVE)'],['finished','🏁 Дууссан (FT)'],['postponed','🟠 Хойшилсон']].map(([value,label])=>`<option value="${value}" ${m.status===value?'selected':''}>${label}</option>`).join('');
        }
        function setAdminMatchStatus(value) {
            const m=getDraftMatch();
            if(!m)return;
            if(goalEdit||goalForm){showToast("Эхлээд гоолын засвараа баталгаажуулах эсвэл болих товч дарна уу.","warning");document.getElementById('admMatchStatus').value=m.status;return;}
            updateScheduleMatch(m.id,'status',value);
        }
        function updateDraftMatchField(field, value, shouldReRender = true) {
            const m = getDraftMatch();
            if (!m) return;

            if (matchLocked(m)) return;
            if (field === "homeTeamId" || field === "awayTeamId") {
                const ok = applySafeTeamSwapOrReplace(m, field, value);
                if (!ok) {
                    renderAdminMatchEditor();
                    return;
                }
            } else {
                if (field === "status" && value === "upcoming" && (m.goals.length || m.cards.length || m.homeScore || m.awayScore)) {
                    renderAdminMatchEditor();
                    askConfirmation("Тоглолтыг товлогдсон төлөвт буцаах уу?", "Энэ тоглолтын гоол, оноо, карт draft дээр цэвэрлэгдэнэ. Хадгалах товч дарахаас нааш сервер өөрчлөгдөхгүй.", "Тийм, цэвэрлэх", () => {
                        m.status = "upcoming"; m.goals = []; m.cards = []; recalcDraftMatchScore(m);
                        markDraftDirty(true); populateAdminMatchesList(m.id); renderAdminScheduleEditor();
                    });
                    return;
                }
                m[field] = value;
                if (field === "status") {
                    if (value === "upcoming") { m.goals = []; m.cards = []; recalcDraftMatchScore(m); }
                    else if (m.goals.length) recalcDraftMatchScore(m);
                }
            }

            markDraftDirty(true);
            if (shouldReRender) {
                populateAdminMatchesList(m.id);
                renderAdminScheduleEditor();
            }
        }

        function appendSequentialGoal() {
            const m = getDraftMatch();
            const playerId = document.getElementById("goalBuilderPlayerSelect")?.value;
            if (!m || !goalForm || !playerId) { showToast("Тоглогч сонгоно уу.", "error"); return; }
            const p = getPlayerById(playerId,adminDraft);
            const expected = goalBuilderOwnGoal ? (goalBuilderTeamId===m.homeTeamId?m.awayTeamId:m.homeTeamId) : goalBuilderTeamId;
            if (!p || p.teamId!==expected) { showToast("Гоолын баг, тоглогчийг шалгана уу.", "error"); return; }
            const editing = goalEdit && goalEdit.matchId===m.id ? m.goals.findIndex(g=>g.id===goalEdit.goalId) : -1;
            if(m.status==='postponed' && editing<0){showToast("Тоглолтын статусыг Явагдаж байна болгож байж шинэ гоол нэмнэ үү.","warning");return;}
            const selected=goalBuilderOwnGoal?'':goalForm.assist;
            const setPiece=selected===':penalty'||selected===':freekick';
            if(setPiece && serverGoalTypeVersion!==1){showToast('Гоолын төрөл бүртгэхэд Backend V3.1 шаардлагатай.','warning');return;}
            const assist=setPiece?':none':selected;
            const goalType=goalBuilderOwnGoal||serverGoalTypeVersion!==1?'':setPiece?selected.slice(1):
                editing>=0&&!goalForm.assistChanged?goalForm.goalType:(selected?'normal':'');
            if(assist && serverAssistVersion!==1){showToast('Code.gs V2.8 Deploy хийнэ үү.','error');return;}
            if(assist && assist!==':none') {const a=getPlayerById(assist,adminDraft);if(!a||a.id===playerId||a.teamId!==goalBuilderTeamId){showToast('Ассист өгсөн тоглогчийг шалгана уу.','error');return;}}
            if(matchLocked(m))return;
            const eventTime=eventTimePayload(goalForm,m);
            if(!eventTime)return;
            const position=goalForm.position;
            const record = {id:editing>=0?m.goals[editing].id:`goal_${Date.now()}_${Math.random().toString(36).slice(2,10)}`,creditedTeamId:goalBuilderTeamId,playerId,isOwnGoal:goalBuilderOwnGoal,...eventTime,...(goalType?{goalType}:{}),...(assist?{assistPlayerId:assist===':none'?null:assist}:{})};
            const apply = () => {
                if (m.status === "upcoming") m.status = "live";
                if (editing>=0){m.goals.splice(editing,1);m.goals.splice(Math.max(0,Math.min(m.goals.length,position)),0,record);} else m.goals.push(record);
                m.goals=SuuV51.chronological(m.goals);
                goalEdit=null; goalForm=null; goalBuilderOwnGoal=false;
                recalcDraftMatchScore(m); markDraftDirty(true);
                populateAdminMatchesList(m.id);
                renderAdminScheduleEditor();
            };
            if (!m.goals.length && (m.homeScore>0 || m.awayScore>0)) {
                askConfirmation("Гоолын дараалал руу шилжих үү?", "Өмнө оруулсан нийт оноог гоолын бүртгэлээр солих бөгөөд бүх гоолыг дарааллаар нь нөхөж оруулна уу. Мастер хадгалалт хүртэл сервер өөрчлөгдөхгүй.", "Шилжих", apply);
            } else apply();
        }

        function moveSequentialGoal(idx, delta) {
            const m = getDraftMatch();
            if (!m || !m.goals[idx]) return;
            const targetIdx = idx + delta;
            if (targetIdx < 0 || targetIdx >= m.goals.length) return;

            const temp = m.goals[idx];
            m.goals[idx] = m.goals[targetIdx];
            m.goals[targetIdx] = temp;

            recalcDraftMatchScore(m);
            markDraftDirty(true);
            renderAdminMatchEditor();
        }

        function deleteSequentialGoal(idx) {
            const m=getDraftMatch(),g=m?.goals[idx];if(!g)return;
            askConfirmation('Гоолыг устгах уу?',`${idx+1}-р гоол болон түүнд бүртгэсэн ассист draft-аас устна.`, 'Устгах',()=>{
                const at=m.goals.findIndex(x=>x.id===g.id);if(at<0)return;
                goalEdit=null;goalForm=null;m.goals.splice(at,1);recalcDraftMatchScore(m);markDraftDirty(true);populateAdminMatchesList(m.id);renderAdminScheduleEditor();
            });
        }

        function appendMatchCard() {
            const m=getDraftMatch();
            if(!m || !cardForm || cardForm.matchId!==m.id || matchLocked(m))return;
            if(m.status==='postponed') {showToast('Тоглолтын статусыг шалгана уу.','warning');return;}
            const player=getPlayerById(cardForm.playerId,adminDraft);
            const timing=eventTimePayload(cardForm,m);
            if(!player || !timing)return;
            if(m.status==='upcoming')m.status='live';
            const next={id:cardForm.id||'card_'+crypto.randomUUID(),playerId:player.id,teamId:player.teamId,type:cardForm.type==='red'?'red':'yellow',...timing};
            const index=m.cards.findIndex(c=>c.id===next.id);
            if(index<0)m.cards.push(next);else m.cards[index]=next;
            m.cards=SuuV51.chronological(m.cards);
            cardForm=null;
            markDraftDirty(true);
            populateAdminMatchesList(m.id);
            renderAdminScheduleEditor();
        }

        function deleteMatchCard(idx) {
            const m = getDraftMatch();
            if (!m) return;
            m.cards.splice(idx, 1);
            markDraftDirty(true);
            renderAdminMatchEditor();
        }

        // 14. ADMIN VIEW 2: DYNAMIC SCHEDULE & CALENDAR EDITOR (Modifies adminDraft directly)
        function renderAdminScheduleEditor() {
            const container = document.getElementById("admScheduleList");
            if (!container || !adminDraft) return;
            const isSuper = currentUser?.role === "superadmin";
            const extend = document.getElementById("admExtendSeason");
            const plan = planSeasonExtension(adminDraft);
            if (extend) {
                extend.classList.toggle("hidden", !isSuper || (!plan.ok && adminDraft.rounds.length !== 8));
                if (plan.ok) extend.innerHTML = `<p class="text-slate-300">Одоогийн 8 тойрог, оноо, тамирчдыг хэвээр хадгалж, 9–12-р тойргийг нэмнэ. Нийт 36 тоглолт. Шинэ өдрүүд: ${plan.rounds.map(r=>esc(r.dateISO)).join(", ")}.</p><button type="button" onclick="extendSeasonTo12()" class="stat-chip active">+ 12 тойрог болгох (9–12 нэмэх)</button>`;
                else extend.innerHTML = `<p class="text-amber-300">12 тойрог болгох боломжгүй: ${esc(plan.reason)}</p>`;
            }

            const teamOpts = (selId) => adminDraft.teams.map(t =>
                `<option value="${t.id}" ${t.id === selId ? "selected" : ""}>${esc(t.emoji)} ${esc(t.name)}</option>`
            ).join("");

            if (adminDraft.rounds.length === 0) {
                container.innerHTML = `<div class="fotmob-card rounded-2xl p-6 text-center text-xs text-slate-400">Тойрог алга байна. Дээрх "+ Шинэ тойрог нэмэх" товчоор нэмнэ үү.</div>`;
                return;
            }

            const entries=buildHomeScheduleEntries(adminDraft.rounds,adminDraft.matches,'ALL',null,todayISO());
            const byRound=new Map(entries.map(entry=>[entry.round.round,entry]));
            if(adminOpenRound!==null && !byRound.has(adminOpenRound))adminOpenRound=preferredRound(entries)?.round.round;
            container.innerHTML = adminDraft.rounds.map((r, rIdx) => {
                const entry=byRound.get(r.round);
                const rMatches=entry.matches;
                const open=adminOpenRound===r.round;

                return `
                    <section class="fotmob-card rounded-2xl p-3.5 sm:p-4">
                        <button type="button" class="round-toggle" data-admin-round="${r.round}" onclick="toggleAdminRound(${r.round})"
                            aria-expanded="${open}" aria-controls="admin-round-${r.round}">${roundSummary(entry,adminDraft)}</button>
                        <div id="admin-round-${r.round}" class="space-y-3 pt-3" ${open?'':'hidden'}>
                        <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-white/[0.08]">
                            <div>
                                ${isSuper ? `
                                    <button type="button" onclick="deleteDraftRound(${rIdx})" class="px-2 py-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 text-[11px] font-display font-bold" title="Тойрог устгах">
                                        Устгах
                                    </button>
                                ` : ""}
                            </div>
                            <div class="flex flex-wrap items-center gap-2">
                                <input type="date" value="${esc(r.dateISO || "")}" onchange="updateDraftRoundDateISO(${rIdx}, this.value)" title="Календараас өдөр сонгох" class="bg-[#142237] border border-white/[0.1] rounded-xl px-2.5 py-1.5 text-xs font-mono text-brand-300">
                                <span class="px-2 py-1.5 text-xs font-semibold text-slate-200">${esc(formatISOToMongolianDate(r.dateISO) || r.dateLabel)}</span>
                                <div class="flex items-center gap-1.5 text-xs">
                                    <span class="text-slate-400">Өнжих:</span>
                                    <select onchange="updateDraftRoundBye(${rIdx}, this.value)" class="bg-[#142237] border border-white/[0.1] rounded-xl px-2.5 py-1.5 text-xs font-display font-bold text-amber-400">
                                        <option value="NONE" ${!r.resting ? "selected" : ""}>Байхгүй (Бүгд)</option>
                                        ${teamOpts(r.resting)}
                                    </select>
                                </div>
                            </div>
                        </div>

                        <div class="space-y-2">
                            ${rMatches.map(m => {
                                const restingConflict = r.resting && (m.homeTeamId === r.resting || m.awayTeamId === r.resting);
                                const scoreTag = m.status === "live"
                                    ? `LIVE ${m.homeScore}:${m.awayScore}`
                                    : m.status === "finished"
                                        ? `FT ${m.homeScore}:${m.awayScore}`
                                        : m.status === "postponed" ? "Хойшилсон" : "Оноо";
                                return `
                                    <div class="space-y-1">
                                        <div class="grid grid-cols-1 sm:grid-cols-12 items-center gap-2 p-2.5 rounded-xl bg-[#142237] border ${restingConflict ? "border-amber-500/45" : "border-white/[0.06]"} text-xs">
                                            <select onchange="updateScheduleMatch('${m.id}', 'homeTeamId', this.value)" class="sm:col-span-4 bg-[#192940] border border-white/[0.08] rounded-lg px-2.5 py-1.5 font-display font-bold text-white">
                                                ${teamOpts(m.homeTeamId)}
                                            </select>
                                            <input type="time" value="${esc(m.time)}" oninput="updateScheduleMatch('${m.id}', 'time', this.value)" class="sm:col-span-2 bg-[#192940] border border-white/[0.08] rounded-lg px-2 py-1.5 font-mono font-bold text-center text-brand-400">
                                            <select onchange="updateScheduleMatch('${m.id}', 'awayTeamId', this.value)" class="sm:col-span-4 bg-[#192940] border border-white/[0.08] rounded-lg px-2.5 py-1.5 font-display font-bold text-white">
                                                ${teamOpts(m.awayTeamId)}
                                            </select>
                                            <div class="sm:col-span-2 flex items-center justify-end gap-1">
                                                <button type="button" onclick="jumpToMatchScoring('${m.id}')" class="px-2 py-1.5 rounded-lg bg-brand-600/20 hover:bg-brand-600/30 text-brand-300 border border-brand-500/30 text-[11px] font-display font-bold whitespace-nowrap">
                                                    ⚽ ${scoreTag}
                                                </button>
                                                ${isSuper ? `
                                                    <button type="button" onclick="deleteDraftMatch('${m.id}')" class="w-7 h-7 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 text-rose-400 flex items-center justify-center shrink-0" title="Тоглолт устгах">
                                                        ✕
                                                    </button>
                                                ` : ""}
                                            </div>
                                        </div>
                                        <div class="flex items-center gap-2 px-1 text-xs"><label class="text-slate-400" for="status-${esc(m.id)}">Төлөв</label><select id="status-${esc(m.id)}" onchange="updateScheduleMatch('${m.id}', 'status', this.value)" class="flex-1 bg-[#192940] border border-white/[0.08] rounded-lg px-2 py-1.5 text-white font-bold">${matchStatusOptions(m)}</select></div>
                                        ${restingConflict ? `<div class="text-[11px] text-amber-400 px-1">⚠️ Анхаар: Энэ тойрогт өнжихөөр тэмдэглэгдсэн баг тоглолтод орсон байна.</div>` : ""}
                                    </div>
                                `;
                            }).join("")}
                        </div>

                        ${isSuper ? `
                            <div class="pt-1">
                                <button type="button" onclick="addDraftMatch(${rIdx})" class="px-3 py-1.5 rounded-xl bg-[#142237] hover:bg-slate-800 border border-white/[0.1] text-brand-400 text-xs font-display font-bold">
                                    + Энэ тойрогт тоглолт нэмэх
                                </button>
                            </div>
                        ` : ""}
                        </div>
                    </section>
                `;
            }).join("");
        }

        function toggleAdminRound(round) {
            adminOpenRound=adminOpenRound===round?null:round;
            for(const button of document.querySelectorAll('#admScheduleList [data-admin-round]')){
                const open=Number(button.dataset.adminRound)===adminOpenRound;
                button.setAttribute('aria-expanded',String(open));
                document.getElementById(button.getAttribute('aria-controls')).hidden=!open;
            }
        }

        function updateDraftRoundDateISO(roundIndex, isoVal) {
            if (!adminDraft?.rounds[roundIndex]) return;
            adminDraft.rounds[roundIndex].dateISO = isoVal;
            const formatted = formatISOToMongolianDate(isoVal);
            if (formatted) {
                adminDraft.rounds[roundIndex].dateLabel = formatted;
            }
            markDraftDirty(true);
            renderAdminScheduleEditor();
            populateAdminMatchSelectors();
        }

        function updateDraftRoundDate(roundIndex, val) {
            if (!adminDraft?.rounds[roundIndex]) return;
            adminDraft.rounds[roundIndex].dateLabel = val;
            markDraftDirty(true);
        }

        function updateDraftRoundBye(roundIndex, byeTeamId) {
            if (!adminDraft?.rounds[roundIndex]) return;
            const resting = byeTeamId === "NONE" ? "" : byeTeamId;
            adminDraft.rounds[roundIndex].resting = resting;
            adminDraft.rounds[roundIndex].attending = resting
                ? adminDraft.teams.map(t => t.id).filter(id => id !== resting)
                : adminDraft.teams.map(t => t.id);
            markDraftDirty(true);
            renderAdminScheduleEditor();
        }

        function updateScheduleMatch(matchId, field, val) {
            if (!adminDraft) return;
            const m = adminDraft.matches.find(x => x.id === matchId);
            if (!m) return;
            if(m.backfill){showToast('Нөхөж бүртгэсэн тоглолтыг Тоглолт & Гоол хэсгээс засна уу.','warning');renderAdminScheduleEditor();return;}
            if (matchLocked(m)) {showToast('Энэ тоглолт зөвхөн харах горимтой.','warning');renderAdminScheduleEditor();return;}
            if(field==='status' && hasStartedMatchClock(m) && val!==m.status){showToast('Цагтай тоглолтын төлөвийг таймерээр удирдана уу.','warning');renderAdminScheduleEditor();return;}

            if (field === "homeTeamId" || field === "awayTeamId") {
                const ok = applySafeTeamSwapOrReplace(m, field, val);
                if (!ok) {
                    renderAdminScheduleEditor();
                    return;
                }
            } else if (field === "status") {
                if (!["upcoming","live","finished","postponed"].includes(val)) return;
                const refreshStatus = () => { renderAdminScheduleEditor(); populateAdminMatchesList(document.getElementById('admMatchSelect')?.value || m.id); };
                if(val===m.status)return;
                if(val==='postponed' && serverMatchStatusVersion!==1){showToast("Хойшилсон төлөвт Code.gs V2.6 шаардлагатай. Deployment-ээ шинэчилнэ үү.","warning");refreshStatus();return;}
                const apply = () => { m.status=val; if(val==="upcoming"){m.goals=[];m.cards=[];m.homeScore=0;m.awayScore=0;} markDraftDirty(true); refreshStatus(); };
                if(val==="upcoming" && (m.goals.length || m.cards.length || m.homeScore || m.awayScore)) {
                    refreshStatus();
                    askConfirmation("Тоглолтыг товлогдсон төлөвт буцаах уу?", "Гоол, карт, оноог draft дээр цэвэрлэнэ. Хадгалсны дараа серверт үйлчилнэ.", "Тийм, цэвэрлэх", apply);
                } else apply();
                return;
            } else {
                m[field] = val;
            }

            markDraftDirty(true);
            if (field !== "time") {
                renderAdminScheduleEditor();
                populateAdminMatchSelectors(m.id);
            }
        }

        function addDraftRound() {
            if (currentUser?.role !== "superadmin" || !adminDraft) return;
            const maxRound = adminDraft.rounds.reduce((max, r) => Math.max(max, Number(r.round || 0)), 0);
            const nextNum = maxRound + 1;

            const lastRound = adminDraft.rounds[adminDraft.rounds.length - 1];
            let nextISO = "";
            if (lastRound?.dateISO) {
                const [y, mo, d] = lastRound.dateISO.split("-").map(Number);
                const dt = new Date(y, mo - 1, d + 7);
                if (!Number.isNaN(dt.getTime())) {
                    const yyyy = dt.getFullYear();
                    const mm = String(dt.getMonth() + 1).padStart(2, "0");
                    const dd = String(dt.getDate()).padStart(2, "0");
                    nextISO = `${yyyy}-${mm}-${dd}`;
                }
            }
            const nextLabel = nextISO ? formatISOToMongolianDate(nextISO) : `${nextNum}-р тойрог`;

            adminOpenRound=nextNum;
            adminDraft.rounds.push({
                round: nextNum,
                title: `${nextNum}-р тойрог`,
                dateISO: nextISO,
                dateLabel: nextLabel,
                attending: adminDraft.teams.map(t => t.id),
                resting: ""
            });
            markDraftDirty(true);
            renderAdminScheduleEditor();
            populateAdminMatchSelectors();
            showToast(`✅ ${nextNum}-р тойрог нэмэгдлээ`, "success");
        }

        function deleteDraftRound(roundIndex) {
            if (currentUser?.role !== "superadmin" || !adminDraft?.rounds[roundIndex]) return;
            const r = adminDraft.rounds[roundIndex];
            const roundMatches = adminDraft.matches.filter(m => Number(m.round) === Number(r.round));
            askConfirmation(
                `${r.round}-р тойргийг устгах уу?`,
                `Энэ тойрог болон дотор нь байгаа ${roundMatches.length} тоглолт устгагдана.`,
                "Устгах",
                () => {
                    adminDraft.rounds.splice(roundIndex, 1);
                    adminDraft.matches = adminDraft.matches.filter(m => Number(m.round) !== Number(r.round));
                    markDraftDirty(true);
                    renderAdminScheduleEditor();
                    populateAdminMatchSelectors();
                }
            );
        }

        function addDraftMatch(roundIndex) {
            if (currentUser?.role !== "superadmin" || !adminDraft?.rounds[roundIndex]) return;
            const r = adminDraft.rounds[roundIndex];
            const pool = r.attending && r.attending.length >= 2 ? r.attending : adminDraft.teams.map(t => t.id);
            const homeId = pool[0] || "t1";
            const awayId = pool[1] || "t2";

            const newId = `r${r.round}_m_${Date.now()}`;
            adminDraft.matches.push({
                id: newId,
                round: r.round,
                homeTeamId: homeId,
                awayTeamId: awayId,
                time: "18:00",
                status: "upcoming",
                homeScore: 0,
                awayScore: 0,
                goals: [],
                cards: []
            });
            markDraftDirty(true);
            renderAdminScheduleEditor();
            populateAdminMatchSelectors(newId);
        }

        function deleteDraftMatch(matchId) {
            if (currentUser?.role !== "superadmin" || !adminDraft) return;
            const m = adminDraft.matches.find(x => x.id === matchId);
            if (!m) return;
            if(m.backfill){showToast('Нөхөж бүртгэсэн дүнг Тоглолт & Гоол хэсгээс засна уу.','warning');return;}
            const hasEvents = (m.goals && m.goals.length > 0) || (m.cards && m.cards.length > 0);
            const doRemove = () => {
                adminDraft.matches = adminDraft.matches.filter(x => x.id !== matchId);
                markDraftDirty(true);
                renderAdminScheduleEditor();
                populateAdminMatchSelectors();
            };
            if (hasEvents) {
                askConfirmation("Тоглолт устгах уу?", "Энэ тоглолтод бүртгэгдсэн гоол болон картууд хамт устгагдана.", "Устгах", doRemove);
            } else {
                doRemove();
            }
        }

        function jumpToMatchScoring(matchId) {
            switchAdminSubTab("match");
            populateAdminMatchSelectors(matchId);
        }

        // 15. ADMIN VIEW 3: TEAMS & ROSTER MANAGEMENT (Super Admin Only, Soft-Delete Preserves Season Stats)
        function renderAdminRosterEditor() {
            if (!adminDraft) return;
            const tGrid = document.getElementById("admTeamsEditGrid");
            const pTeamSel = document.getElementById("admPTeam");

            tGrid.innerHTML = adminDraft.teams.map((t, idx) => `
                <div class="p-3 rounded-xl bg-[#142237] border border-white/[0.07] space-y-2">
                    <div class="flex items-center gap-2">
                        <span class="text-lg">${esc(t.emoji)}</span>
                        <span class="flex-1 font-bold text-white break-words">${esc(t.name)}</span>
                        <button type="button" onclick="editDraftTeamName(${idx})" class="stat-chip">✎ Засах</button>
                    </div>
                    <div class="flex items-center gap-2 text-xs">
                        <span class="text-slate-400">Ахлагч:</span>
                        <span class="flex-1 text-slate-200 font-semibold break-words">${esc(captainNames(t.id, adminDraft) || "Сонгогдоогүй")}</span>
                    </div>
                </div>
            `).join("");

            const curTeam = pTeamSel.value || "t1";
            pTeamSel.innerHTML = adminDraft.teams.map(t => `<option value="${t.id}">${esc(t.emoji)} ${esc(t.name)}</option>`).join("");
            pTeamSel.value = curTeam;

            renderDraftPlayersList();
        }

        function editDraftTeamName(idx) {
            if (currentUser?.role !== "superadmin" || !adminDraft?.teams[idx]) return;
            const next = window.prompt("Багийн шинэ нэр", adminDraft.teams[idx].name);
            if (next === null) return;
            const name = next.trim();
            if (!name || name.length > 100) { showToast("Багийн нэр 1–100 тэмдэгт байна.", "error"); return; }
            updateDraftTeam(idx, "name", name);
            renderAdminRosterEditor();
        }
        function updateDraftTeam(idx, field, val) {
            if (!adminDraft?.teams[idx]) return;
            adminDraft.teams[idx][field] = val;
            markDraftDirty(true);
            if (field === "name") {
                const pTeamSel = document.getElementById("admPTeam");
                if (pTeamSel) {
                    const cur = pTeamSel.value;
                    pTeamSel.innerHTML = adminDraft.teams.map(t => `<option value="${t.id}">${esc(t.emoji)} ${esc(t.name)}</option>`).join("");
                    pTeamSel.value = cur;
                }
                renderDraftPlayersList();
                renderAdminScheduleEditor();
                populateAdminMatchSelectors(getDraftMatch()?.id);
            }
        }

        function playerHasSeasonStats(playerId) {
            if (!adminDraft) return false;
            return adminDraft.matches.some(m =>
                m.backfill?.some(row=>row.playerId===playerId) ||
                (m.goals || []).some(g => String(g.playerId) === String(playerId) || g.assistPlayerId===playerId) ||
                (m.cards || []).some(c => String(c.playerId) === String(playerId))
            );
        }

        function renderDraftPlayersList() {
            if (!adminDraft) return;
            const container = document.getElementById("admRosterItems");
            const countLabel = document.getElementById("admRosterTotalLabel");
            const q = (document.getElementById("admRosterFilterInput")?.value || "").toLowerCase().trim();

            const activeCount = adminDraft.players.filter(p => !p.isLeft).length;
            const leftCount = adminDraft.players.length - activeCount;
            countLabel.textContent = `Нийт ${activeCount} идэвхтэй${leftCount > 0 ? ` • ${leftCount} гарсан` : ""}`;

            const teamFilter = populateTeamFilter("admRosterTeamFilter", adminDraft);
            const list = adminDraft.players.filter(p => (teamFilter === "ALL" || p.teamId === teamFilter) &&
                (!q || p.name.toLowerCase().includes(q) || String(p.number).toLowerCase().includes(q) || getTeamById(p.teamId, adminDraft).name.toLowerCase().includes(q))
            );

            container.innerHTML = list.map(p => {
                const t = getTeamById(p.teamId, adminDraft);
                const hasStats = playerHasSeasonStats(p.id);
                return `
                    <div class="py-2.5 px-2 flex items-center justify-between gap-2 text-xs ${p.isLeft ? "opacity-70" : ""}">
                        <div class="min-w-0">
                            <span class="font-display font-bold ${p.isLeft ? "text-slate-400 line-through" : "text-white"}">${esc(t.emoji)} #${esc(p.number)} ${esc(p.name)}</span>
                            ${p.isCaptain && !p.isLeft ? `<span class="ml-1 text-[10px] text-amber-400 font-bold">(C)</span>` : p.isViceCaptain&&!p.isLeft?`<span class="vice-captain-label">VC</span>`:""}
                            ${p.isLeft ? `<span class="ml-1.5 px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 text-[10px] font-display font-bold">Гарсан</span>` : ""}
                            <span class="ml-2 text-[11px] text-slate-400">${esc(p.position)}</span>
                        </div>
                        <div class="flex items-center gap-1.5 shrink-0">
                            <button type="button" onclick="loadDraftPlayerForEdit('${p.id}')" class="px-2.5 py-1 rounded-lg bg-[#142237] border border-white/[0.08] text-slate-300 hover:text-brand-400 font-semibold">Засах</button>
                            ${p.isLeft ? `
                                <button type="button" onclick="restoreDraftPlayer('${p.id}')" class="px-2 py-1 rounded-lg bg-brand-500/15 text-brand-300 hover:bg-brand-500/25 font-semibold" title="Багт буцаан оруулах">Буцаах</button>
                                ${!hasStats ? `<button type="button" onclick="permanentlyDeleteDraftPlayer('${p.id}')" class="px-2 py-1 rounded-lg text-rose-400 hover:bg-rose-500/15 font-semibold" title="Статистикгүй тул бүрмөсөн устгах">Бүр устгах</button>` : ""}
                            ` : `
                                <button type="button" onclick="removeDraftPlayer('${p.id}')" class="px-2.5 py-1 rounded-lg bg-rose-500/10 text-rose-400 hover:bg-rose-500/25 font-semibold" title="Устгах (Улирал дуустал 'Гарсан' төлөвтэй үлдэнэ)">🗑️ Устгах</button>
                            `}
                        </div>
                    </div>
                `;
            }).join("");
        }

        function loadDraftPlayerForEdit(playerId) {
            const p = getPlayerById(playerId, adminDraft);
            if (!p) return;
            document.getElementById("admEditPlayerId").value = p.id;
            document.getElementById("admPName").value = p.name;
            document.getElementById("admPTeam").value = p.teamId;
            document.getElementById("admPNumber").value = p.number;
            document.getElementById("admPPos").value = p.position;
            document.getElementById("admPCaptain").checked = Boolean(p.isCaptain);
            document.getElementById("admPViceCaptain").checked = Boolean(p.isViceCaptain);
            document.getElementById("admPlayerFormHeading").textContent = `Тоглогч засах: ${p.name}`;
            document.getElementById("admPApplyBtn").textContent = "Өөрчлөлт оруулах";
            document.getElementById("admCancelEditPlayer").classList.remove("hidden");
        }

        function resetDraftPlayerForm() {
            document.getElementById("admEditPlayerId").value = "";
            document.getElementById("admPName").value = "";
            document.getElementById("admPNumber").value = "";
            document.getElementById("admPCaptain").checked = false;
            document.getElementById("admPViceCaptain").checked = false;
            document.getElementById("admPPos").value = "Тодорхойгүй";
            document.getElementById("admPlayerFormHeading").textContent = "Шинэ тоглогч нэмэх";
            document.getElementById("admPApplyBtn").textContent = "+ Жагсаалтад нэмэх";
            document.getElementById("admCancelEditPlayer").classList.add("hidden");
        }

        function applyDraftPlayerForm() {
            if (!adminDraft) return;
            const editId = document.getElementById("admEditPlayerId").value;
            const name = document.getElementById("admPName").value.trim();
            const teamId = document.getElementById("admPTeam").value;
            const number = document.getElementById("admPNumber").value.trim().replace(/^#/, "") || "-";
            const position = document.getElementById("admPPos").value;
            const isCaptain = document.getElementById("admPCaptain").checked;
            const isViceCaptain = !isCaptain && document.getElementById("admPViceCaptain").checked;

            if (!name) {
                showToast("Тоглогчийн нэрийг оруулна уу", "error");
                return;
            }

            if (editId) {
                const idx = adminDraft.players.findIndex(p => String(p.id) === String(editId));
                if (idx !== -1) {
                    const prevTeamId = adminDraft.players[idx].teamId;
                    adminDraft.players[idx] = { ...adminDraft.players[idx], name, teamId, number, position, isCaptain, isViceCaptain };
                    syncTeamCaptainFromPlayers(adminDraft, prevTeamId);
                    syncTeamCaptainFromPlayers(adminDraft, teamId);
                }
            } else {
                adminDraft.players.push({
                    id: `p_${Date.now()}`,
                    teamId,
                    name,
                    number,
                    position,
                    isCaptain,
                    isViceCaptain,
                    isLeft: false
                });
                syncTeamCaptainFromPlayers(adminDraft, teamId);
            }

            resetDraftPlayerForm();
            markDraftDirty(true);
            renderAdminRosterEditor();
            renderAdminMatchEditor();
        }

        function removeDraftPlayer(playerId) {
            if (currentUser?.role !== "superadmin" || !adminDraft) return;
            const p = getPlayerById(playerId, adminDraft);
            if (!p) return;

            askConfirmation(
                `${p.name} тоглогчийг устгах уу?`,
                "Улирал дуустал Мэргэн буучид болон тоглолтын хүснэгтэд гоол, статистикийг нь хадгалж 'Гарсан' төлөвтэй харуулна.",
                "Тийм, гарсан болгох",
                () => {
                    p.isLeft = true;
                    p.isCaptain = false;
                    p.isViceCaptain = false;
                    syncTeamCaptainFromPlayers(adminDraft, p.teamId);
                    markDraftDirty(true);
                    renderAdminRosterEditor();
                    renderAdminMatchEditor();
                }
            );
        }

        function restoreDraftPlayer(playerId) {
            if (currentUser?.role !== "superadmin" || !adminDraft) return;
            const p = getPlayerById(playerId, adminDraft);
            if (!p) return;
            p.isLeft = false;
            markDraftDirty(true);
            renderAdminRosterEditor();
            renderAdminMatchEditor();
        }

        function permanentlyDeleteDraftPlayer(playerId) {
            if (currentUser?.role !== "superadmin" || !adminDraft) return;
            if (playerHasSeasonStats(playerId)) {
                showToast("Энэ тоглогчид гоол/карт бүртгэгдсэн тул улирал дуустал устгах боломжгүй", "error");
                return;
            }
            adminDraft.players = adminDraft.players.filter(p => String(p.id) !== String(playerId));
            markDraftDirty(true);
            renderAdminRosterEditor();
            renderAdminMatchEditor();
        }

        // 16A. ADMIN VIEW 4: WEB TEXTS & PRIZE DASHBOARD (Super Admin Only)
        function renderAdminTextsEditor() {
            if (!adminDraft) return;
            const s = adminDraft.settings || DEFAULT_SETTINGS;
            const fields = [
                { key: "leagueTitle", label: "Лигийн үндсэн гарчиг", wide: false },
                { key: "seasonBadge", label: "Улирлын шошго (Badge)", wide: false },
                { key: "leagueSubtitle", label: "Толгой хэсгийн дэд тайлбар", wide: true },
                { key: "scheduleTitle", label: "Хуваарь табын гарчиг", wide: false },
                { key: "scheduleSubtitle", label: "Хуваарь табын тайлбар", wide: false },
                { key: "standingsTitle", label: "Хүснэгт табын гарчиг", wide: false },
                { key: "standingsSubtitle", label: "Хүснэгт табын тайлбар", wide: false },
                { key: "tieBreakerTitle", label: "Оноо тэнцсэн дүрмийн гарчиг", wide: true },
                { key: "tieBreakerText", label: "Оноо тэнцсэн дүрмийн дэлгэрэнгүй", wide: true, textarea: true },
                { key: "prizeSecTitle", label: "Шагналын сангийн гарчиг", wide: false },
                { key: "prizeSecSubtitle", label: "Шагналын сангийн тайлбар", wide: false },
                { key: "teamFeeNote", label: "Багуудын бооцооны тайлбар", wide: false },
                { key: "companySupportNote", label: "Байгууллагын санхүүжилтийн тайлбар", wide: false },
                { key: "totalPoolNote", label: "Нийт шагналын сангийн тайлбар", wide: false },
                { key: "teamsSubtitle", label: "Багууд табын тайлбар", wide: false },
                { key: "footerText", label: "Хөл хэсгийн текст (Footer)", wide: true }
            ];

            renderDraftNavLabels();
            renderMenuVisibilityEditor();
            document.getElementById("admTextsGrid").innerHTML = fields.map(f => `
                <div class="${f.wide ? "sm:col-span-2" : ""}">
                    <label class="block text-[11px] text-slate-400 mb-1">${esc(f.label)}</label>
                    ${f.textarea
                        ? `<textarea rows="3" oninput="updateDraftSetting('${f.key}', this.value)" class="w-full bg-[#142237] border border-white/[0.1] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-brand-500">${esc(s[f.key] ?? "")}</textarea>`
                        : `<input type="text" value="${esc(s[f.key] ?? "")}" oninput="updateDraftSetting('${f.key}', this.value)" class="w-full bg-[#142237] border border-white/[0.1] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-brand-500">`
                    }
                </div>
            `).join("");

            const p = adminDraft.prizes || DEFAULT_PRIZES;
            document.getElementById("admPrizeInputs").innerHTML = `
                <div>
                    <label class="block text-[11px] text-slate-400 mb-1">Багуудын бооцоо (₮)</label>
                    <input type="number" value="${p.teamFeeTotal}" oninput="updateDraftPrize('teamFeeTotal', this.value)" class="w-full bg-[#142237] border border-white/[0.1] rounded-xl px-3 py-2 font-mono text-xs text-white">
                </div>
                <div>
                    <label class="block text-[11px] text-slate-400 mb-1">Байгууллагын санхүүжилт (₮)</label>
                    <input type="number" value="${p.companySupport}" oninput="updateDraftPrize('companySupport', this.value)" class="w-full bg-[#142237] border border-white/[0.1] rounded-xl px-3 py-2 font-mono text-xs text-white">
                </div>
                <div>
                    <label class="block text-[11px] text-slate-400 mb-1">Лигийн аварга баг (₮)</label>
                    <input type="number" value="${p.championPrize}" oninput="updateDraftPrize('championPrize', this.value)" class="w-full bg-[#142237] border border-white/[0.1] rounded-xl px-3 py-2 font-mono text-xs text-amber-400">
                </div>
                <div>
                    <label class="block text-[11px] text-slate-400 mb-1">Мэргэн бууч (₮)</label>
                    <input type="number" value="${p.topScorerPrize}" oninput="updateDraftPrize('topScorerPrize', this.value)" class="w-full bg-[#142237] border border-white/[0.1] rounded-xl px-3 py-2 font-mono text-xs text-brand-400">
                </div>
            `;
        }

        function renderMenuVisibilityEditor() {
            if (!adminDraft || currentUser?.role !== 'superadmin') return;
            const choices = readMenuVisibility(adminDraft.settings[MENU_VISIBILITY]);
            const label = item => esc(publicNavLabel(adminDraft.settings,item));
            const field = document.getElementById('admMenuVisibilityOptions');
            field.innerHTML = PUBLIC_NAV.map(item => `<label class="news-button">
                <input type="checkbox" data-menu-id="${item.id}" ${choices[item.id]?'checked':''}
                    onchange="setMenuVisibility('${item.id}',this.checked)">
                <span aria-hidden="true">${item.icon}</span> ${label(item)}</label>`).join('');
            field.disabled = !serverMenuVisibility;
            document.getElementById('admMenuEnableAll').disabled = !serverMenuVisibility;
            document.getElementById('admMenuCancel').disabled = !serverMenuVisibility;
            document.getElementById('admMenuUnsupported').hidden = serverMenuVisibility;
            const preview = PUBLIC_NAV.filter(({id})=>choices[id]).map(item=>
                `<li class="news-button"><span aria-hidden="true">${item.icon}</span> ${label(item)}</li>`).join('');
            document.getElementById('admMenuDesktop').innerHTML = preview;
            document.getElementById('admMenuMobile').innerHTML = preview;
        }

        function setMenuVisibility(id, enabled) {
            if (!adminDraft || currentUser?.role !== 'superadmin' || !serverMenuVisibility ||
                !Object.hasOwn(DEFAULT_MENU_VISIBILITY,id) || typeof enabled !== 'boolean') return;
            const choices = {...readMenuVisibility(adminDraft.settings[MENU_VISIBILITY]),[id]:enabled};
            if (!Object.values(choices).includes(true)) {
                showToast('Дор хаяж нэг цэс идэвхтэй байх ёстой.','warning');
            } else {
                adminDraft.settings[MENU_VISIBILITY] = JSON.stringify(choices);
                markDraftDirty(!isStateEquivalent(adminDraft,draftBaseSnapshot));
            }
            renderMenuVisibilityEditor();
            document.querySelector(`#admMenuVisibilityOptions [data-menu-id="${id}"]`)?.focus({preventScroll:true});
        }

        function enableAllPublicMenus() {
            if (!adminDraft || currentUser?.role !== 'superadmin' || !serverMenuVisibility) return;
            if (!Object.values(readMenuVisibility(adminDraft.settings[MENU_VISIBILITY])).includes(false)) return;
            adminDraft.settings[MENU_VISIBILITY] = JSON.stringify(DEFAULT_MENU_VISIBILITY);
            markDraftDirty(!isStateEquivalent(adminDraft,draftBaseSnapshot));
            renderMenuVisibilityEditor();
        }

        function cancelMenuVisibility() {
            if (!adminDraft || currentUser?.role !== 'superadmin' || !serverMenuVisibility) return;
            const saved = draftBaseSnapshot.settings[MENU_VISIBILITY];
            if (saved === undefined) delete adminDraft.settings[MENU_VISIBILITY];
            else adminDraft.settings[MENU_VISIBILITY] = saved;
            markDraftDirty(!isStateEquivalent(adminDraft,draftBaseSnapshot));
            renderMenuVisibilityEditor();
        }

        function renderDraftNavLabels() {
            const root=document.getElementById('admNavLabelsGrid');
            if(!root||!adminDraft||currentUser?.role!=='superadmin')return;
            const groups=[['Үндсэн вебийн цэс',PUBLIC_NAV],['Дэд таб ба холбоос',PUBLIC_SUB_NAV],['Админ самбарын цэс',ADMIN_NAV.filter(it=>it.key)]];
            root.innerHTML=groups.map(([title,items])=>`<div class="space-y-2"><h5 class="text-xs font-bold text-brand-400">${title}</h5><div class="grid grid-cols-1 sm:grid-cols-2 gap-2">${items.map(it=>`<label class="block text-[11px] text-slate-400">${it.icon} ${esc(it.label)}<input type="text" data-nav-setting="${it.key}" maxlength="40" value="${esc(navLabel(adminDraft.settings,it))}" oninput="updateDraftSetting('${it.key}',this.value)" class="mt-1 w-full bg-[#142237] border border-white/[0.1] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-brand-500"></label>`).join('')}</div></div>`).join('');
        }
        function resetDraftNavLabels() {
            if (!adminDraft||currentUser?.role!=='superadmin') return;
            Object.assign(adminDraft.settings,NAV_DEFAULTS);markDraftDirty(true);renderDraftNavLabels();renderAdminSubTabs();renderMenuVisibilityEditor();
            showToast('Цэсийн анхны нэр сэргээгдлээ. Хадгалах товч дарна уу.','success');
        }
        function updateDraftSetting(key, val) {
            if (!adminDraft||currentUser?.role!=='superadmin'||!Object.hasOwn(DEFAULT_SETTINGS,key)) return;
            if (!adminDraft.settings) adminDraft.settings = { ...DEFAULT_SETTINGS };
            adminDraft.settings[key] = NAV_KEYS.has(key)?String(val).slice(0,40):val;
            markDraftDirty(true);
            if(NAV_KEYS.has(key)) {
                renderAdminSubTabs();
                renderMenuVisibilityEditor();
            }
        }

        function resetDraftSettingsToDefaults() {
            if (!adminDraft) return;
            const menu = adminDraft.settings[MENU_VISIBILITY];
            adminDraft.settings = { ...DEFAULT_SETTINGS, rosterCorrection20261204: adminDraft.settings?.rosterCorrection20261204 || "" };
            if (menu !== undefined) adminDraft.settings[MENU_VISIBILITY] = menu;
            markDraftDirty(true);
            renderAdminTextsEditor();
            renderAdminSubTabs();
            showToast("Текстүүд анхны утга руу буцлаа (Хадгалах товч дарж баталгаажуулна уу)", "warning");
        }

        function updateDraftPrize(field, val) {
            if (!adminDraft) return;
            adminDraft.prizes[field] = Number(val || 0);
            markDraftDirty(true);
        }

        // 16B. ADMIN VIEW 5: AUTH (HASHED), RECOVERY, CONFLICT ARCHIVE & SEASON RESET (Super Admin Only)
        function renderAdminSystemEditor() {
            if (!adminDraft) return;
            const resetDesc = document.getElementById("admResetDesc");
            if (resetDesc) {
                const activeP = adminDraft.players.filter(p => !p.isLeft).length;
                resetDesc.textContent = `Багууд, ${activeP} идэвхтэй тоглогч болон хуваарийг хэвээр үлдээж, бүх ${adminDraft.matches.length} тоглолтын гоол, карт, оноог 0:0 (Товлогдсон) төлөвт шилжүүлнэ.`;
            }

            renderConflictArchiveList();
        }

        function renderConflictArchiveList() {
            const box = document.getElementById("admConflictArchiveList");
            if (!box) return;
            if (!conflictArchiveCache || conflictArchiveCache.length === 0) {
                box.innerHTML = `<div class="text-xs text-slate-500 py-3 text-center border border-dashed border-white/[0.08] rounded-xl">Одоогоор зэрэг засварын архивлагдсан дата байхгүй байна.</div>`;
                return;
            }
            box.innerHTML = conflictArchiveCache.map(item => {
                const dt = new Date(item.createdAt || Date.now());
                const timeStr = `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,"0")}-${String(dt.getDate()).padStart(2,"0")} ${String(dt.getHours()).padStart(2,"0")}:${String(dt.getMinutes()).padStart(2,"0")}`;
                return `
                    <div class="p-3 rounded-xl bg-[#142237] border border-white/[0.07] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                        <div class="min-w-0 space-y-0.5">
                            <div class="flex items-center gap-2 flex-wrap">
                                <span class="font-display font-bold text-amber-300">@${esc(item.submittedBy)}</span>
                                <span class="text-slate-500 font-mono text-[11px]">${timeStr}</span>
                            </div>
                            <div class="text-[11px] text-slate-300">${esc(item.diffSummary)}</div>
                        </div>
                        <div class="flex items-center gap-1.5 shrink-0">
                            <button type="button" onclick="restoreConflictArchiveItem('${item.id}')" class="px-2.5 py-1 rounded-lg bg-brand-600/20 hover:bg-brand-600/35 text-brand-300 border border-brand-500/30 font-display font-bold">
                                Draft руу татах
                            </button>
                            <button type="button" onclick="deleteConflictArchiveItem('${item.id}')" class="px-2 py-1 rounded-lg text-rose-400 hover:bg-rose-500/15">✕</button>
                        </div>
                    </div>
                `;
            }).join("");
        }

        function restoreConflictArchiveItem(archiveId) {
            if(currentUser?.role!=='superadmin')return;
            const item = conflictArchiveCache.find(x => x.id === archiveId);
            if (!item || !item.snapshot) return;
            askConfirmation(
                "Архивлагдсан датаг сэргээх үү?",
                `@${item.submittedBy}-ий хадгалсан хувилбар таны Draft руу орно. Веб рүү оруулах бол дараа нь "Хадгалах" товчийг дарна уу.`,
                "Draft руу татах",
                () => {
                    adminDraft = normalizeState(item.snapshot);
                    markDraftDirty(true);
                    populateAdminMatchSelectors();
                    refreshOpenAdminViews();
                    showToast("✅ Архивын дата Draft руу татагдлаа", "success");
                }
            );
        }

        async function deleteConflictArchiveItem(archiveId) {
            if (currentUser?.role !== "superadmin") return;
            try { requireOk(await apiRequest("archiveDelete", {id:archiveId})); await loadConflictArchive(); }
            catch (err) { showToast(err.message, "error"); }
        }

        function confirmManualSeasonReset() {
            if (currentUser?.role !== "superadmin" || !adminDraft) return;
            const removeLeft = Boolean(document.getElementById("admResetRemoveLeftPlayers")?.checked);
            askConfirmation(
                "Улирлын бүх оноог 0:0 болгох уу?",
                `Бүх ${adminDraft.matches.length} тоглолтын гоолын дараалал, карт, оноо цэвэрлэгдэнэ.${removeLeft ? " Мөн 'Гарсан' тоглогчид устгагдана." : ""} Цэвэрлэсний дараа мастер хадгалах товчийг дарж баталгаажуулна.`,
                "Тийм, оноо тэглэх",
                async () => {
                    adminDraft.matches = adminDraft.matches.map(m => ({
                        ...m,
                        status: "upcoming",
                        homeScore: 0,
                        awayScore: 0,
                        goals: [],
                        cards: []
                    }));
                    if (removeLeft) {
                        adminDraft.players = adminDraft.players.filter(p => !p.isLeft);
                    }
                    markDraftDirty(true);
                    populateAdminMatchSelectors();
                    refreshOpenAdminViews();
                    showToast("Оноо draft дээр тэглэгдлээ. Мастер хадгалах товчийг дарна уу.", "warning");
                }
            );
        }

        // 17. CLIPBOARD, HASH ROUTING, KEYBOARD & BOOTSTRAP
        function checkHashRoute() {
            if(isAdminPage){openAdminModal(requestedAdminMatch());return;}
            const hash=location.hash;
            const legacy=hash.match(LEGACY_ADMIN_HASH);
            if(legacy){location.replace(adminUrl(legacy[1]));return;}
            const staticArticle = location.pathname.match(/^\/news\/(news_[A-Za-z0-9_-]{1,95})\.html$/);
            const [part,id] = staticArticle ? ['news',staticArticle[1]] : hash.slice(1).split('/');
            const tab=part==='statistics'?'stats':part;
            newsDetailId=tab==='news'&&newsValidId(id)?id:'';
            if(tab==='media')mediaTab=id==='highlights'?'archive':Object.hasOwn(mediaTabs,id)?id:'live';
            switchMainTab(tab||'home',false);
        }

        // V4.1: derived, read-only stats and calendar. No new API fields.
        function captainNames(id, state) {return state.players.filter(p=>p.teamId===id && p.isCaptain && !p.isLeft).map(p=>p.name).join(", ");}
        function populateTeamFilter(id, state) {
            const el=document.getElementById(id); if(!el) return "ALL";
            const current=el.value || "ALL";
            el.innerHTML='<option value="ALL">Бүх баг</option>'+state.teams.map(t=>`<option value="${esc(t.id)}">${esc(t.emoji)} ${esc(t.name)}</option>`).join('');
            el.value=state.teams.some(t=>t.id===current)?current:"ALL"; return el.value;
        }
        function addDaysISO(iso, n) {
            if(!/^\d{4}-\d{2}-\d{2}$/.test(iso||'')) return '';
            const d=new Date(iso+'T00:00:00Z'); if(!Number.isFinite(+d))return '';
            d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);
        }
        // Never overwrite a round, change an existing kickoff, or invent a bye.
        function planSeasonExtension(state) {
            const rs=state.rounds.slice().sort((a,b)=>a.round-b.round), ids=state.teams.map(t=>t.id);
            const pair=(a,b)=>[a,b].sort().join('|');
            const fail=(reason)=>({ok:false,reason});
            if(rs.length!==8||rs.some((r,i)=>r.round!==i+1)||state.matches.length!==24) return fail('Зөвхөн одоо байгаа 8 тойрог, 24 тоглолтын хуваарийг сунгана.');
            const byes=Object.fromEntries(ids.map(id=>[id,0])), pairs={};
            for(const r of rs){
                if(!ids.includes(r.resting))return fail('Өнжих багийг шалгана уу.');byes[r.resting]++;
                const ms=state.matches.filter(m=>m.round===r.round);
                if(ms.length!==3||ms.some(m=>m.homeTeamId===m.awayTeamId||!ids.includes(m.homeTeamId)||!ids.includes(m.awayTeamId)||[m.homeTeamId,m.awayTeamId].includes(r.resting)))return fail('Тойргийн багийн оноолтыг шалгана уу.');
                if(new Set(ms.map(m=>pair(m.homeTeamId,m.awayTeamId))).size!==3)return fail('Давхардсан тоглолт байна.');
                ms.forEach(m=>{const k=pair(m.homeTeamId,m.awayTeamId);pairs[k]=(pairs[k]||0)+1;});
            }
            if(Object.values(byes).some(x=>x!==2)||Object.keys(pairs).length!==6||Object.values(pairs).some(x=>x!==4))return fail('Эхний 8 тойргийн өнжих баг, хослол тэнцүү биш байна.');
            if(new Set(rs.slice(4).map(r=>r.resting)).size!==4)return fail('5–8-р тойргийн өнжих баг давхардсан байна.');
            const last=rs[7].dateISO;
            if(!addDaysISO(last,7)||rs.some(r=>!addDaysISO(r.dateISO,0)||r.dateISO>last))return fail('8-р тойргийн огноог шалгана уу.');
            const rounds=[],matches=[],existingIds=new Set(state.matches.map(m=>m.id));
            for(let i=0;i<4;i++){
                const src=rs[4+i], round=9+i, dateISO=addDaysISO(last,7*(i+1));
                rounds.push({round,title:`${round}-р тойрог`,dateISO,dateLabel:formatISOToMongolianDate(dateISO),attending:ids.filter(id=>id!==src.resting),resting:src.resting});
                const ms=state.matches.filter(m=>m.round===src.round).slice().sort((a,b)=>a.time.localeCompare(b.time));
                for(let j=0;j<ms.length;j++){
                    const m=ms[j];let id=`r${round}_m${j+1}`;while(existingIds.has(id))id+='_new';existingIds.add(id);
                    // Reverse listed sides to alternate home/away where possible.
                    matches.push({id,round,homeTeamId:m.awayTeamId,awayTeamId:m.homeTeamId,time:m.time,status:'upcoming',homeScore:0,awayScore:0,goals:[],cards:[]});
                }
            }
            return {ok:true,rounds,matches};
        }
        function extendSeasonTo12(){
            if(currentUser?.role!=='superadmin'||!adminDraft||saving)return;
            const plan=planSeasonExtension(adminDraft);
            if(!plan.ok){showToast(plan.reason,'error');return;}
            askConfirmation('12 тойрог болгох уу?', '9–12-р тойргийн 12 тоглолтыг нэмнэ. Өмнөх 8 тойрог, тоглогчид, гоол, карт хэвээр. Өдрүүд 8-р тойргоос долоо хоногоор үргэлжилж, цагийг 5–8-р тойргоос авна. Хадгалах хүртэл сервер өөрчлөгдөхгүй.', 'Нэмэх', ()=>{
                const checked=planSeasonExtension(adminDraft); if(!checked.ok){showToast(checked.reason,'error');return;}
                adminDraft.rounds.push(...checked.rounds);adminDraft.matches.push(...checked.matches);markDraftDirty(true);renderAdminScheduleEditor();populateAdminMatchSelectors();showToast('9–12-р тойрог нэмэгдлээ. Хадгалах товч дарна уу.');
            });
        }
        let statsView='league';
        const statFilters={round:'ALL',team:'ALL',player:'ALL',a:'t1',b:'t2',match:'ALL'};
        const statViewLabels=[['league','Лиг'],['round','Тойрог'],['team','Багууд'],['player','Тамирчид'],['h2h','H2H'],['match','Тоглолт'],['records','Рекорд']];
        const sfNum=(v)=>Number.isFinite(v)?String(Math.round(v*100)/100):'—';
        const pct=(a,b)=>b?`${sfNum(100*a/b)}%`:'—';
        function teamText(id,state=appState){const t=state.teams.find(t=>t.id===id);return t?`${t.emoji} ${t.name}`:'—';}
        function statMatchLabel(m,state=appState){return `${m.round}-р тойрог · ${teamText(m.homeTeamId,state)} ${m.homeScore}:${m.awayScore} ${teamText(m.awayTeamId,state)}`;}
        function goalSequenceComplete(m){
            if(m.backfill)return false;
            return (m.goals||[]).filter(g=>g.creditedTeamId===m.homeTeamId).length===m.homeScore && (m.goals||[]).filter(g=>g.creditedTeamId===m.awayTeamId).length===m.awayScore && (m.goals||[]).every(g=>[m.homeTeamId,m.awayTeamId].includes(g.creditedTeamId));
        }
        function statData(state,round='ALL'){
            const ms=state.matches.filter(m=>m.status==='finished'&&(round==='ALL'||String(m.round)===String(round))).slice().sort((a,b)=>(state.rounds.find(r=>r.round===a.round)?.dateISO||'').localeCompare(state.rounds.find(r=>r.round===b.round)?.dateISO||'')||a.time.localeCompare(b.time)||a.round-b.round||a.id.localeCompare(b.id));
            const teams=Object.fromEntries(state.teams.map(t=>[t.id,{id:t.id,n:0,w:0,d:0,l:0,gf:0,ga:0,pts:0,cs:0,y:0,r:0,first:0,comeback:0,leadLost:0,seq:0,form:[],scorers:new Set(),maxWin:0,maxLoss:0,winRun:0,unbeaten:0,goalRun:0,curWin:0,curUnbeaten:0,curGoal:0}]));
            const players=Object.fromEntries(state.players.map(p=>[p.id,{id:p.id,goals:0,assists:0,own:0,y:0,r:0,matches:0,brace:0,hat:0,poker:0,five:0,best:0,first:0,equal:0,lead:0,winner:0,byOpponent:{},byRound:{}}]));
            let total=0,draws=0,own=0,y=0,r=0,complete=0,recorded=0;
            for(const m of ms){
                const h=teams[m.homeTeamId],a=teams[m.awayTeamId];if(!h||!a)continue;
                const hs=m.homeScore,as=m.awayScore,goals=m.goals||[];total+=hs+as;draws+=+(hs===as);recorded+=goals.length;
                for(const [t,gf,ga] of [[h,hs,as],[a,as,hs]]){
                    const result=gf>ga?'W':gf===ga?'D':'L';t.n++;t.gf+=gf;t.ga+=ga;t.w+=+(result==='W');t.d+=+(result==='D');t.l+=+(result==='L');t.pts+=result==='W'?3:result==='D'?1:0;t.cs+=+(ga===0);t.form.push(result);t.maxWin=Math.max(t.maxWin,gf-ga);t.maxLoss=Math.max(t.maxLoss,ga-gf);
                    t.curWin=result==='W'?t.curWin+1:0;t.curUnbeaten=result!=='L'?t.curUnbeaten+1:0;t.curGoal=gf>0?t.curGoal+1:0;t.winRun=Math.max(t.winRun,t.curWin);t.unbeaten=Math.max(t.unbeaten,t.curUnbeaten);t.goalRun=Math.max(t.goalRun,t.curGoal);
                }
                const counts={};
                goals.forEach(g=>{
                    const p=players[g.playerId];
                    if(g.isOwnGoal){own++;if(p)p.own++;return;}
                    if(g.assistPlayerId && g.assistPlayerId!==g.playerId && players[g.assistPlayerId])players[g.assistPlayerId].assists++;
                    if(!p)return;p.goals++;counts[p.id]=(counts[p.id]||0)+1;teams[g.creditedTeamId]?.scorers.add(p.id);
                    const opp=g.creditedTeamId===m.homeTeamId?m.awayTeamId:m.homeTeamId;
                    p.byOpponent[opp]=(p.byOpponent[opp]||0)+1;p.byRound[m.round]=(p.byRound[m.round]||0)+1;
                });
                for(const row of m.backfill || []){
                    const p=players[row.playerId], roster=state.players.find(x=>x.id===row.playerId);
                    if(!p||!roster)continue;
                    p.assists+=row.assists;
                    if(!row.goals)continue;
                    p.goals+=row.goals;counts[p.id]=(counts[p.id]||0)+row.goals;
                    recorded+=row.goals;teams[roster.teamId]?.scorers.add(p.id);
                    const opp=roster.teamId===m.homeTeamId?m.awayTeamId:m.homeTeamId;
                    p.byOpponent[opp]=(p.byOpponent[opp]||0)+row.goals;p.byRound[m.round]=(p.byRound[m.round]||0)+row.goals;
                }
                Object.entries(counts).forEach(([id,n])=>{const p=players[id];p.matches++;p.best=Math.max(p.best,n);p.brace+=+(n===2);p.hat+=+(n===3);p.poker+=+(n===4);p.five+=+(n>=5);});
                for(const c of m.cards||[]){const key=c.type==='red'?'r':'y';if(key==='r')r++;else y++;if(teams[c.teamId])teams[c.teamId][key]++;if(players[c.playerId])players[c.playerId][key]++;}
                if(!goalSequenceComplete(m))continue;complete++;h.seq++;a.seq++;
                let sh=0,sa=0,hTrailed=false,aTrailed=false,hLed=false,aLed=false;
                goals.forEach((g,i)=>{
                    const home=g.creditedTeamId===m.homeTeamId,t=home?h:a,p=g.isOwnGoal?null:players[g.playerId];
                    const before=home?sh-sa:sa-sh;if(home)sh++;else sa++;const after=home?sh-sa:sa-sh;
                    if(i===0){t.first++;if(p)p.first++;}
                    if(p&&before===-1&&after===0)p.equal++;
                    if(p&&before===0&&after===1)p.lead++;
                    // Decisive goal: winning team's (opponent final score + 1)th goal.
                    if(p&&((home&&hs>as&&sh===as+1)||(!home&&as>hs&&sa===hs+1)))p.winner++;
                    if(sh<sa){hTrailed=true;aLed=true;}else if(sa<sh){aTrailed=true;hLed=true;}
                });
                h.comeback+=+(hs>as&&hTrailed);a.comeback+=+(as>hs&&aTrailed);
                h.leadLost+=+(hs<=as&&hLed);a.leadLost+=+(as<=hs&&aLed);
            }
            return {ms,teams,players,total,draws,own,y,r,complete,recorded};
        }
        const statKpi=(label,value)=>`<div class="stat-card"><div class="text-[11px] text-slate-400">${esc(label)}</div><div class="text-xl sm:text-2xl font-display font-extrabold text-brand-400 mt-1 break-words">${esc(String(value))}</div></div>`;
        const statGrid=(pairs)=>`<div class="stat-grid">${pairs.map(([l,v])=>statKpi(l,v)).join('')}</div>`;
        const statBox=(title,body)=>`<div class="fotmob-card rounded-2xl p-3 sm:p-5 space-y-3"><h3 class="font-display font-extrabold text-white text-sm">${esc(title)}</h3>${body}</div>`;
        const statTable=(headers,rows)=>`<div class="overflow-x-auto"><table class="stat-table"><thead><tr>${headers.map(h=>`<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(row=>`<tr>${row.map(x=>`<td>${esc(String(x))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
        function statBar(label,val,max){return `<div class="flex items-center gap-2 text-xs"><span class="w-28 sm:w-40 break-words">${esc(label)}</span><div class="flex-1 h-3 rounded-full bg-slate-700 overflow-hidden"><div class="h-full bg-brand-500 rounded-full" style="width:${max?100*val/max:0}%"></div></div><strong class="w-8 text-right font-mono">${esc(String(val))}</strong></div>`;}
        function statSelect(key,items,label){return `<label class="flex flex-col gap-1 text-[11px] text-slate-400 min-w-0">${esc(label)}<select onchange="setStatsFilter('${key}',this.value)" class="max-w-full bg-[#192940] border border-white/[0.1] rounded-lg px-2 py-2 text-xs text-white">${items.map(([v,l])=>`<option value="${esc(v)}" ${String(statFilters[key])===String(v)?'selected':''}>${esc(l)}</option>`).join('')}</select></label>`;}
        function setStatsView(view){if(statViewLabels.some(x=>x[0]===view)){statsView=view;renderStatistics();}}
        function setStatsFilter(key,value){if(key in statFilters){statFilters[key]=value;if(key==='a'&&value===statFilters.b)statFilters.b=appState.teams.find(t=>t.id!==value)?.id||'';if(key==='b'&&value===statFilters.a)statFilters.a=appState.teams.find(t=>t.id!==value)?.id||'';renderStatistics();}}
        function renderStatistics(){
            const nav=document.getElementById('statsNav'),filters=document.getElementById('statsFilters'),out=document.getElementById('statsContent');if(!nav||!out)return;
            nav.innerHTML=statViewLabels.map(([v,l])=>`<button class="stat-chip ${statsView===v?'active':''}" onclick="setStatsView('${v}')" aria-pressed="${statsView===v}">${esc(l)}</button>`).join('');
            const state=appState, teamOpts=state.teams.map(t=>[t.id,teamText(t.id)]), roundOpts=[['ALL','Бүх тойрог'],...state.rounds.map(r=>[String(r.round),r.title])];
            if(!roundOpts.some(x=>x[0]===statFilters.round))statFilters.round='ALL';
            const all=statData(state), d=statData(state,statFilters.round), teamRows=Object.values(d.teams).sort((a,b)=>b.pts-a.pts||(b.gf-b.ga)-(a.gf-a.ga)||b.gf-a.gf);
            const playerRows=Object.values(d.players).sort((a,b)=>b.goals-a.goals||b.winner-a.winner||String(state.players.find(p=>p.id===a.id)?.name).localeCompare(String(state.players.find(p=>p.id===b.id)?.name),'mn'));
            const pname=id=>state.players.find(p=>p.id===id)?.name||'Тоглогч';
            const pteam=id=>teamText(state.players.find(p=>p.id===id)?.teamId);
            const note=`<p class="text-[11px] text-slate-400">Дууссан ${d.ms.length} тоглолтоос ${d.complete} тоглолтын гоолын дараалал бүрэн. Гоолын дараалалгүй үр дүнг багийн дүн, нийт гоолд тооцно; хувийн болон явцын статистик зөвхөн бүртгэлтэй гоолоор тооцогдоно. Brace/Hat-trick/Poker нь яг 2/3/4 гоол, 5+ тусдаа. Тоглогчийн бодит ирц бүртгэхгүй.</p>`;
            const blank='<div class="fotmob-card rounded-2xl p-5 text-center text-sm text-slate-400">Одоогоор дууссан тоглолт байхгүй байна.</div>';
            const roundFilter=statSelect('round',roundOpts,'Тойрог');
            filters.innerHTML=statsView==='league'||statsView==='records'?'' : statsView==='h2h'?statSelect('a',teamOpts,'1-р баг')+statSelect('b',teamOpts,'2-р баг'):statsView==='match'?statSelect('match',[['ALL','Тоглолт сонгох'],...all.ms.map(m=>[m.id,statMatchLabel(m)])],'Дууссан тоглолт'):roundFilter;
            let html='';
            if(statsView==='league'||statsView==='round'){
                const scope=statsView==='league'?all:d;
                const pl=Object.values(scope.players).filter(p=>p.goals>0).sort((a,b)=>b.goals-a.goals);
                const leader=pl.length?pl.filter(p=>p.goals===pl[0].goals).map(p=>pname(p.id)).join(', ')+' · '+pl[0].goals:'—';
                html=statGrid([['Дууссан / Нийт',`${scope.ms.length}/${statsView==='league'?state.matches.length:state.matches.filter(m=>statFilters.round==='ALL'||String(m.round)===statFilters.round).length}`],['Нийт гоол',scope.total],['Дундаж гоол',scope.ms.length?sfNum(scope.total/scope.ms.length):'—'],['Тэнцээ',scope.draws],['Шар / Улаан',`${scope.y} / ${scope.r}`],['Авто гоол',scope.own],['Гоолтой тамирчин',pl.length],['Hat-trick',Object.values(scope.players).reduce((n,p)=>n+p.hat,0)]]);
                const rr=state.rounds.filter(r=>statsView==='league'||statFilters.round==='ALL'||String(r.round)===statFilters.round).map(r=>({label:r.title,v:scope.ms.filter(m=>m.round===r.round).reduce((n,m)=>n+m.homeScore+m.awayScore,0),n:scope.ms.filter(m=>m.round===r.round).length}));
                const max=Math.max(1,...rr.map(r=>r.v));
                html+=statBox('Тойрог бүрийн нийт гоол',rr.map(r=>statBar(`${r.label} (${r.n})`,r.v,max)).join(''));
                html+=statBox('Мэргэн бууч',`<p class="text-brand-400 font-bold">${esc(leader)}</p>`);
                const ap=Object.values(scope.players).filter(p=>p.assists>0).sort((a,b)=>b.assists-a.assists||b.goals-a.goals);
                html+=statBox('Ассистын статистик',ap.length?statTable(['Тамирчин','Ассист','Гоол + Ассист'],ap.map(p=>[pname(p.id),p.assists,p.goals+p.assists])):'<p class="text-slate-400 text-xs">Ассист бүртгэгдээгүй байна.</p>');
                html+=statBox('Багийн үзүүлэлт',statTable(['Баг','ТГ','Х','Т','ХГ','ОГ–АГ','Оноо'],Object.values(scope.teams).sort((a,b)=>b.pts-a.pts||b.gf-b.ga-(a.gf-a.ga)||b.gf-a.gf).map(t=>[teamText(t.id),t.n,t.w,t.d,t.l,`${t.gf}–${t.ga}`,t.pts])));
                if(statsView==='round')html+=statBox('Тоглолтын үр дүн',scope.ms.length?scope.ms.map(m=>`<div class="stat-card text-xs">${esc(statMatchLabel(m))}</div>`).join(''):'<p class="text-slate-400 text-xs">Тоглолт дуусаагүй.</p>');
                if(!scope.ms.length)html+=blank;
            }else if(statsView==='team'){
                filters.innerHTML+=statSelect('team',[['ALL','Бүх баг'],...teamOpts],'Баг');
                const ts=teamRows.filter(t=>statFilters.team==='ALL'||t.id===statFilters.team);
                html=statBox('Багуудын харьцуулалт',statTable(['Баг','ТГ','Х','Т','ХГ','ОГ','АГ','ГЗ','Оноо'],ts.map(t=>[teamText(t.id),t.n,t.w,t.d,t.l,t.gf,t.ga,t.gf-t.ga,t.pts])));
                html+=ts.map(t=>statBox(teamText(t.id),statGrid([['Хожлын хувь',pct(t.w,t.n)],['Онооны хувь',pct(t.pts,t.n*3)],['Дундаж оруулсан гоол',t.n?sfNum(t.gf/t.n):'—'],['Дундаж алдсан гоол',t.n?sfNum(t.ga/t.n):'—'],['Clean sheet',t.cs],['Оноо / тоглолт',t.n?sfNum(t.pts/t.n):'—'],['Гоолтой тамирчин',t.scorers.size],['Шар / Улаан',`${t.y} / ${t.r}`],['Fair Play торгууль',t.y+3*t.r],['Дараалсан хожлын рекорд',t.winRun],['Хожигдолгүй дараалал',t.unbeaten],['Дараалсан гоолтой тоглолт',t.goalRun],['Эхэлж гоолдсон',t.first],['Comeback хожил',t.comeback],['Тэргүүлээд оноо алдсан',t.leadLost],['Явц бүрэн тоглолт',`${t.seq}/${t.n}`]])+`<p class="text-xs text-slate-400">Сүүлийн 5: ${esc(t.form.slice(-5).join(' · ')||'—')} · Хамгийн том хожлын зөрүү: ${t.maxWin} · Хожигдлын зөрүү: ${t.maxLoss}</p>`)).join('');
            }else if(statsView==='player'){
                filters.innerHTML+=statSelect('team',[['ALL','Бүх баг'],...teamOpts],'Баг');
                const ps=playerRows.filter(p=>statFilters.team==='ALL'||state.players.find(x=>x.id===p.id)?.teamId===statFilters.team);
                if(statFilters.player!=='ALL'&&!ps.some(p=>p.id===statFilters.player))statFilters.player='ALL';
                filters.innerHTML+=statSelect('player',[['ALL','Бүх тамирчин'],...ps.map(p=>[p.id,pname(p.id)])],'Тамирчин');
                const selected=ps.filter(p=>statFilters.player==='ALL'||p.id===statFilters.player);
                html=statBox('Тамирчдын бүртгэгдсэн амжилт',statTable(['Тамирчин','Баг','Гоол','Гоолтой тоглолт','2','3','4','5+','Шар','Улаан','Авто'],selected.map(p=>[pname(p.id),pteam(p.id),p.goals,p.matches,p.brace,p.hat,p.poker,p.five,p.y,p.r,p.own])));
                if(statFilters.player!=='ALL'&&selected.length){const p=selected[0],pl=state.players.find(x=>x.id===p.id),team=d.teams[pl.teamId];html+=statBox(pname(p.id)+' · '+teamText(pl.teamId),statGrid([['Нийт гоол',p.goals],['Гоолтой тоглолт',p.matches],['Нэг тоглолтын дээд гоол',p.best],['Багийн гоолд эзлэх хувь',pct(p.goals,team?.gf||0)],['Эхний гоол',p.first],['Тэнцүүлсэн гоол',p.equal],['Тэргүүлүүлсэн гоол',p.lead],['Шийдвэрлэх гоол',p.winner],['Fair Play торгууль',p.y+3*p.r]])+`<h4 class="text-xs font-bold">Өрсөлдөгч тус бүрийн эсрэг</h4>${state.teams.filter(t=>t.id!==pl.teamId).map(t=>statBar(teamText(t.id),p.byOpponent[t.id]||0,Math.max(1,...Object.values(p.byOpponent)))).join('')}<h4 class="text-xs font-bold">Тойрог тус бүр</h4>${state.rounds.filter(r=>statFilters.round==='ALL'||String(r.round)===statFilters.round).map(r=>statBar(r.title,p.byRound[r.round]||0,Math.max(1,...Object.values(p.byRound)))).join('')}`);}
            }else if(statsView==='h2h'){
                const a=statFilters.a,b=statFilters.b;const ms=all.ms.filter(m=>[m.homeTeamId,m.awayTeamId].includes(a)&&[m.homeTeamId,m.awayTeamId].includes(b)&&a!==b);
                const x=statData({...state,matches:ms}),t=x.teams[a],u=x.teams[b];
                html=statBox(teamText(a)+' vs '+teamText(b),statGrid([['Тоглосон',ms.length],['Тэнцээ',x.draws]])+statTable(['Үзүүлэлт',teamText(a),teamText(b)],[['Хожил',t.w,u.w],['Оруулсан гоол',t.gf,u.gf],['Оноо',t.pts,u.pts],['Шар карт',t.y,u.y],['Улаан карт',t.r,u.r]])+ms.map(m=>`<div class="stat-card text-xs">${esc(statMatchLabel(m))}</div>`).join(''));
            }else if(statsView==='match'){
                const m=all.ms.find(m=>m.id===statFilters.match);
                if(!m)html=statBox('Тоглолтын анализ','<p class="text-xs text-slate-400">Дууссан тоглолтоо сонгоно уу.</p>');
                else if(m.backfill)html=statBox(statMatchLabel(m),'<p>Гоолын дараалал тодорхойгүй.</p>'+statTable(['Тамирчин','Гоол','Ассист'],m.backfill.map(row=>[pname(row.playerId),row.goals,row.assists])));
                else {let h=0,a=0;const seq=(m.goals||[]).map((g,i)=>{if(g.creditedTeamId===m.homeTeamId)h++;else a++;return [i+1,teamText(g.creditedTeamId),pname(g.playerId)+(g.isOwnGoal?' (авто гоол)':''),`${h}:${a}`];});html=statBox(statMatchLabel(m),statGrid([['Нийт гоол',m.homeScore+m.awayScore],['Бүртгэлтэй гоол',m.goals.length],['Шар карт',m.cards.filter(c=>c.type==='yellow').length],['Улаан карт',m.cards.filter(c=>c.type==='red').length]])+(goalSequenceComplete(m)?'':'<p class="text-xs text-amber-300">Дараалал дутуу — явцын дүнг бүрэн гэж үзэхгүй.</p>')+statTable(['№','Гоол авсан баг','Тамирчин','Явц'],seq));}
            }else{
                const p=Object.values(all.players),t=Object.values(all.teams),ms=all.ms;
                const leaders=(rows,key,name)=>{const max=Math.max(0,...rows.map(x=>x[key]));return max?rows.filter(x=>x[key]===max).map(x=>name(x.id)).join(', ')+' · '+max:'—';};
                const biggest=Math.max(0,...ms.map(m=>Math.abs(m.homeScore-m.awayScore))),most=Math.max(0,...ms.map(m=>m.homeScore+m.awayScore));
                const records=[['Golden Boot / Мэргэн бууч',leaders(p,'goals',pname)],['Hat-trick',leaders(p,'hat',pname)],['Нэг тоглолтын дээд гоол',leaders(p,'best',pname)],['Эхний гоол',leaders(p,'first',pname)],['Шийдвэрлэх гоол',leaders(p,'winner',pname)],['Хамгийн олон гоолтой баг',leaders(t,'gf',id=>teamText(id))],['Comeback',leaders(t,'comeback',id=>teamText(id))],['Дараалсан хожил',leaders(t,'winRun',id=>teamText(id))],['Clean sheet',leaders(t,'cs',id=>teamText(id))],['Хамгийн том хожил',biggest?ms.filter(m=>Math.abs(m.homeScore-m.awayScore)===biggest).map(m=>statMatchLabel(m)).join(' · '):'—'],['Хамгийн олон гоолтой тоглолт',ms.length?ms.filter(m=>m.homeScore+m.awayScore===most).map(m=>statMatchLabel(m)).join(' · '):'—']];
                const played=t.filter(x=>x.n>0);if(played.length){const min=Math.min(...played.map(x=>x.ga/x.n)),fair=Math.min(...played.map(x=>(x.y+3*x.r)/x.n));records.push(['Шилдэг хамгаалалт (алдсан гоол / тоглолт)',played.filter(x=>x.ga/x.n===min).map(x=>teamText(x.id)).join(', ')+' · '+sfNum(min)],['Fair Play (торгууль / тоглолт)',played.filter(x=>(x.y+3*x.r)/x.n===fair).map(x=>teamText(x.id)).join(', ')+' · '+sfNum(fair)]);}
                html=records.map(([l,v])=>statBox(l,`<p class="font-bold text-brand-400 break-words">${esc(v)}</p>`)).join('');
            }
            const notesData=statsView==='h2h'?statData({...state,matches:all.ms.filter(m=>[m.homeTeamId,m.awayTeamId].includes(statFilters.a)&&[m.homeTeamId,m.awayTeamId].includes(statFilters.b))}):statsView==='match'?statData({...state,matches:all.ms.filter(m=>m.id===statFilters.match)}):(statsView==='league'||statsView==='records')?all:d;
            out.innerHTML=html+note.replace(`Дууссан ${d.ms.length} тоглолтоос ${d.complete}`,`Дууссан ${notesData.ms.length} тоглолтоос ${notesData.complete}`);
        }
        let calendarMonth='',calendarSelected='';
        function todayISO(){return new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Ulaanbaatar'});}
        function calendarToday(){calendarSelected=todayISO();calendarMonth=calendarSelected.slice(0,7);renderCalendar();}
        function changeCalendarMonth(delta){const [y,m]=(calendarMonth||todayISO().slice(0,7)).split('-').map(Number);const date=new Date(Date.UTC(y,m-1+delta,1));calendarMonth=date.toISOString().slice(0,7);calendarSelected='';renderCalendar();}
        function selectCalendarDate(iso){calendarSelected=iso;calendarMonth=iso.slice(0,7);renderCalendar();}
        function openCalendarRound(round){switchMainTab('schedule');selectRoundFilter(String(round));document.getElementById('scheduleHeading').scrollIntoView({behavior:'smooth'});}
        function renderCalendar(){
            const grid=document.getElementById('calendarGrid'),details=document.getElementById('calendarDetails');if(!grid)return;
            const today=todayISO();if(!calendarMonth){const first=appState.rounds.find(r=>r.dateISO>=today)||appState.rounds[0];calendarSelected=first?.dateISO||today;calendarMonth=calendarSelected.slice(0,7);}
            const [y,m]=calendarMonth.split('-').map(Number),offset=(new Date(Date.UTC(y,m-1,1)).getUTCDay()+6)%7,last=new Date(Date.UTC(y,m,0)).getUTCDate();
            document.getElementById('calendarMonthLabel').textContent=`${y} он · ${m}-р сар`;
            const weekdays=['Да','Мя','Лх','Пү','Ба','Бя','Ня'];
            const cells=weekdays.map(d=>`<div class="text-center text-[11px] text-slate-400 font-bold py-1">${d}</div>`);
            for(let i=0;i<offset;i++)cells.push('<div class="calendar-day empty"></div>');
            for(let day=1;day<=last;day++){
                const iso=`${calendarMonth}-${String(day).padStart(2,'0')}`,rs=appState.rounds.filter(r=>r.dateISO===iso),ms=appState.matches.filter(m=>rs.some(r=>r.round===m.round));
                cells.push(`<button type="button" class="calendar-day ${rs.length?'event':''} ${iso===calendarSelected?'selected':''}" onclick="selectCalendarDate('${iso}')" aria-label="${esc(iso+(rs.length?' '+rs.map(r=>r.title).join(', '):''))}" aria-pressed="${iso===calendarSelected}"><span class="calendar-date ${iso===today?'text-brand-400':''}">${day}</span>${rs.map(r=>`<span class="calendar-tag">${r.round}-р тойрог</span>`).join('')}${ms.length?`<span class="text-[10px] text-slate-400">${ms.length} ⚽</span>`:''}</button>`);
            }
            grid.innerHTML=cells.join('');
            const rs=appState.rounds.filter(r=>r.dateISO===calendarSelected);
            details.innerHTML=rs.length?rs.map(r=>statBox(`${r.title} · ${formatISOToMongolianDate(r.dateISO)}`,`<p class="text-xs text-slate-400">Ирэх: ${esc(r.attending.map(id=>teamText(id)).join(' · '))}</p><p class="text-xs text-amber-300">Өнжих: ${esc(teamText(r.resting))}</p>${appState.matches.filter(m=>m.round===r.round).slice().sort((a,b)=>a.time.localeCompare(b.time)).map(m=>`<div class="stat-card text-xs flex items-center gap-2 justify-between"><span>${esc(teamText(m.homeTeamId))}</span><strong class="whitespace-nowrap font-mono text-brand-400">${esc(m.status==='postponed'?'Хойшилсон':m.status==='upcoming'?m.time:`${m.homeScore}:${m.awayScore}`)}</strong><span class="text-right">${esc(teamText(m.awayTeamId))}</span></div>`).join('')}<button class="stat-chip active" onclick="openCalendarRound(${r.round})">Тойргийн хуваарь нээх →</button>`)).join(''):'<p class="text-xs text-slate-400">'+(calendarSelected?'Энэ өдөр тоглолт товлоогүй.':'Тоглолттой өдрөө сонгоно уу.')+'</p>';
        }

        // V4.3: scanned guideline pages, hosted alongside index.html on GitHub Pages.
        // Use contiguous lower-case filenames udirdamj-1.jpg (or .png/.jpeg/.webp), etc.
        const GUIDELINE_MAX_PAGES = 30;
        const GUIDELINE_EXTENSIONS = ['jpg','png','jpeg','webp'];
        let guidelinesLoading = false, guidelinesLoaded = false;
        function probeGuidelinePage(number, version) {
            return new Promise(resolve => {
                let pending = GUIDELINE_EXTENSIONS.length, finished = false;
                const probes = GUIDELINE_EXTENSIONS.map(ext => {
                    const filename = `udirdamj-${number}.${ext}`;
                    const img = new Image();
                    return {filename, img};
                });
                const finish = result => {
                    if (finished) return;
                    finished = true; clearTimeout(timer);
                    probes.forEach(p => {p.img.onload = null; p.img.onerror = null;});
                    resolve(result);
                };
                const timer = setTimeout(() => finish(null), 10000);
                probes.forEach(({filename, img}) => {
                    img.onload = () => { if(img.naturalWidth > 0) finish({filename,img}); else if(--pending === 0) finish(null); };
                    img.onerror = () => {if(--pending === 0) finish(null);};
                    img.src = `/${filename}?v=${version}`;
                });
            });
        }
        async function loadGuidelines(force = false) {
            if (guidelinesLoading || (guidelinesLoaded && !force)) return;
            const root = document.getElementById('guidelinesPages');
            const status = document.getElementById('guidelinesStatus');
            const refresh = document.getElementById('guidelinesRefresh');
            if(!root || !status || !refresh) return;
            guidelinesLoading = true; refresh.disabled = true;
            const version = force ? String(Date.now()) : '4.3';
            status.textContent = 'Удирдамж ачаалж байна…';
            root.replaceChildren();
            let count = 0;
            try {
                for(let number = 1; number <= GUIDELINE_MAX_PAGES; number++) {
                    const page = await probeGuidelinePage(number,version);
                    if(!page) break;
                    count++;
                    const fig = document.createElement('figure');
                    fig.className = 'guideline-page';
                    const caption = document.createElement('figcaption');
                    const label = document.createElement('span');
                    label.textContent = `Хуудас ${number}`;
                    const actions = document.createElement('div');
                    actions.className = 'guideline-actions';
                    const open = document.createElement('a');
                    open.className = 'news-button'; open.href = page.img.src;
                    open.target = '_blank'; open.rel = 'noopener noreferrer'; open.textContent = 'Томоор харах ↗';
                    const download = document.createElement('a');
                    download.className = 'news-button'; download.href = page.img.src;
                    download.download = page.filename; download.textContent = 'Татах';
                    actions.append(open,download); caption.append(label,actions);
                    const scan = document.createElement('a');
                    scan.className = 'guideline-scan'; scan.href = page.img.src;
                    scan.target = '_blank'; scan.rel = 'noopener noreferrer';
                    scan.setAttribute('aria-label', `Удирдамжийн ${number}-р хуудсыг томоор харах`);
                    page.img.alt = `Тэмцээний удирдамж — ${number}-р хуудас`;
                    page.img.width = page.img.naturalWidth; page.img.height = page.img.naturalHeight;
                    scan.append(page.img); fig.append(caption,scan); root.append(fig);
                    status.textContent = `${count} хуудас ачааллаа…`;
                }
                status.textContent = count ? `Нийт ${count} хуудас · Зураг дээр дарж томоор харах боломжтой.` : 'Удирдамжийн зураг хараахан оруулаагүй байна, эсвэл ачаалагдсангүй. Дараа дахин шалгана уу.';
            } catch (_) {status.textContent = count ? `${count} хуудас ачааллаа. Үлдсэн хуудсыг уншиж чадсангүй.` : 'Удирдамжийг ачаалж чадсангүй. Дахин шинэчилнэ үү.';}
            finally {guidelinesLoading = false; guidelinesLoaded = true; refresh.disabled = false;}
        }

// V4.7 / V2.4: bounded rich text tree, shared validator on both ends.
// No raw user HTML, style, event attributes or executable URLs are stored.
const RICH_TAGS = ['div','p','h2','h3','ul','ol','li','blockquote','strong','em','u','a','br'];
const RICH_BLOCKS = ['div','p','h2','h3','ul','ol','li','blockquote'];
function richSafeHref(value) {
  if(typeof value!=='string'||value.length>2048||/[\s\u0000-\u001f\u007f<>"'\\]/.test(value)) return '';
  return /^https?:\/\/[a-z0-9\[\]]/i.test(value)?value:'';
}
function richPlain(nodes) {
  function walk(items){let out='';for(const n of items){if(typeof n==='string'){out+=n;continue;}if(n.tag==='br'){out+='\n';continue;}const block=RICH_BLOCKS.includes(n.tag);if(block&&out&&!out.endsWith('\n'))out+='\n';out+=walk(n.children);if(block&&!out.endsWith('\n'))out+='\n';}return out;}
  return walk(nodes).replace(/\n{3,}/g,'\n\n').trim();
}
function validateRichBody(input) {
  let count=0,chars=0;
  function walk(nodes,depth){
    if(!Array.isArray(nodes)||depth>24)throw new Error('Rich text nesting limit.');
    return nodes.map(n=>{
      if(++count>3000)throw new Error('Rich text formatting limit.');
      if(typeof n==='string'){chars+=n.length;if(chars>15000)throw new Error('Article body exceeds 15000 characters.');return n;}
      if(!n||typeof n!=='object'||!RICH_TAGS.includes(n.tag)||!Array.isArray(n.children))throw new Error('Unsupported rich text element.');
      const out={tag:n.tag,children:walk(n.children,depth+1)};
      if(n.tag==='br'&&out.children.length)throw new Error('Invalid line break.');
      if(n.tag==='a'){const href=richSafeHref(n.href);if(!href)throw new Error('Only HTTP/HTTPS links are allowed.');out.href=href;}
      return out;
    });
  }
  const tree=walk(input,0);
  if(JSON.stringify(tree).length>120000||richPlain(tree).length>15000)throw new Error('Article formatting or length limit.');
  return tree;
}

        // V4.7 Rich text: convert browser DOM into a restricted, portable document tree.
        function richBodyHtml(nodes){
            const tree=validateRichBody(nodes);
            const walk=items=>items.map(n=>typeof n==='string'?esc(n).replace(/\r\n?|\n/g,'<br>'):n.tag==='br'?'<br>':n.tag==='a'?`<a href="${esc(n.href)}" target="_blank" rel="noopener noreferrer">${walk(n.children)}</a>`:`<${n.tag}>${walk(n.children)}</${n.tag}>`).join('');
            return walk(tree);
        }
        function articleBodyMarkup(a,editor=false){
            if(Array.isArray(a.bodyRich))try{return richBodyHtml(a.bodyRich);}catch(_){}
            return editor?esc(a.body||'').replace(/\r\n?|\n/g,'<br>'):esc(a.body||'');
        }
        function richFromDom(root){
            const alias={B:'strong',I:'em',U:'u',H1:'h2',H4:'h3',H5:'h3',H6:'h3'};
            const skip=new Set(['SCRIPT','STYLE','IFRAME','OBJECT','EMBED','SVG','MATH','IMG','VIDEO','AUDIO','FORM','INPUT','BUTTON','TEMPLATE','META','LINK','NOSCRIPT']);
            let count=0;
            function walk(nodes,depth=0){
                if(depth>32)throw new Error('Formatting is too deeply nested.');
                const out=[];
                for(const n of nodes){
                    if(++count>12000)throw new Error('Formatting is too complex.');
                    if(n.nodeType===3){if(n.nodeValue)out.push(n.nodeValue);continue;}
                    if(n.nodeType!==1||skip.has(n.tagName))continue;
                    let children=walk(n.childNodes,depth+1),tag=alias[n.tagName]||n.tagName.toLowerCase();
                    if(tag==='br'){out.push({tag:'br',children:[]});continue;}
                    // Word/Docs/ChatGPT commonly paste inline styles rather than semantic marks.
                    const s=n.style;
                    if(s){
                        if((s.textDecorationLine||s.textDecoration||'').includes('underline')&&tag!=='u')children=[{tag:'u',children}];
                        if(/italic|oblique/i.test(s.fontStyle||'')&&tag!=='em')children=[{tag:'em',children}];
                        if((s.fontWeight==='bold'||Number(s.fontWeight)>=600)&&tag!=='strong')children=[{tag:'strong',children}];
                    }
                    if(tag==='a'){const href=richSafeHref(n.getAttribute('href'));if(href)out.push({tag:'a',href,children});else out.push(...children);}
                    else if(RICH_TAGS.includes(tag))out.push({tag,children});
                    else out.push(...children);
                }
                return out;
            }
            return validateRichBody(walk(root.childNodes));
        }
        function richEditorMarkup(a){
            const commands=[['bold','B','Тод'],['italic','I','Налуу'],['underline','U','Доогуур зураас'],['p','¶','Энгийн догол мөр'],['h2','H2','Дэд гарчиг'],['h3','H3','Жижиг дэд гарчиг'],['insertUnorderedList','• Жагсаалт','Сумтай жагсаалт'],['insertOrderedList','1. Жагсаалт','Дугаартай жагсаалт'],['blockquote','❝','Эшлэл'],['createLink','🔗','Холбоос'],['unlink','⛓','Холбоос салгах'],['removeFormat','Tx','Формат арилгах'],['undo','↶','Буцаах'],['redo','↷','Дахин хийх']];
            return `<div class="rich-editor-wrap"><div id="richBodyLabel" class="rich-label">Дэлгэрэнгүй мэдээ *</div><div class="rich-toolbar" role="toolbar" aria-label="Мэдээ форматлах">${commands.map(([cmd,label,title])=>`<button type="button" data-rich-command="${cmd}" title="${esc(title)}" aria-label="${esc(title)}" class="news-button rich-tool rich-${cmd}">${label}</button>`).join('')}</div><div id="richNewsEditor" contenteditable="true" role="textbox" aria-multiline="true" aria-labelledby="richBodyLabel" spellcheck="true" class="news-body rich-body rich-editor" data-placeholder="Мэдээг бичих эсвэл форматтайгаар хуулж оруулна…">${articleBodyMarkup(a,true)}</div><div class="rich-editor-meta"><span>Bold, Italic, H2/H3, жагсаалт, эшлэл, холбоос. Зургаа доорх хэсгээс хавсаргана.</span><span id="richBodyCount">${(a.body||'').length}/15000</span></div><details class="rich-preview"><summary>Уншигчийн харагдац (Preview)</summary><div id="richBodyPreview" class="news-body ${Array.isArray(a.bodyRich)?'rich-body':''}">${articleBodyMarkup(a)}</div></details></div>`;
        }
        let richSelection=null,richEditorInvalid=false,richEditorBaseline="";
        function richEditorElement(){return document.getElementById('richNewsEditor');}
        function rememberRichSelection(){
            const editor=richEditorElement(),sel=window.getSelection();if(!editor||!sel?.rangeCount)return;
            const r=sel.getRangeAt(0);if(editor.contains(r.startContainer)&&editor.contains(r.endContainer))richSelection=r.cloneRange();
        }
        function restoreRichSelection(editor){
            editor.focus();const sel=window.getSelection();if(!sel)return;
            const r=richSelection&&editor.contains(richSelection.startContainer)&&editor.contains(richSelection.endContainer)?richSelection:document.createRange();
            if(r!==richSelection){r.selectNodeContents(editor);r.collapse(false);}
            sel.removeAllRanges();sel.addRange(r);
        }
        function syncRichEditor(mark=true){
            const editor=richEditorElement();if(!editor||!newsDraft||newsBusy)return !richEditorInvalid;
            try{
                const tree=richFromDom(editor),body=richPlain(tree);
                richEditorInvalid=false;editor.removeAttribute('aria-invalid');
                // Avoid converting an untouched legacy plain-text article merely by opening it.
                if(mark||JSON.stringify(tree)!==richEditorBaseline){newsDraft.bodyRich=tree;newsDraft.body=body;richEditorBaseline=JSON.stringify(tree);newsSaveAttempt=null;newsSetDirty(true);updateNewsSaveLabel();}
                const count=document.getElementById('richBodyCount');if(count)count.textContent=body.length+'/15000';
                const preview=document.getElementById('richBodyPreview');if(preview){preview.classList.add('rich-body');preview.innerHTML=richBodyHtml(tree);}
                return true;
            }catch(e){richEditorInvalid=true;editor.setAttribute('aria-invalid','true');const count=document.getElementById('richBodyCount');if(count)count.textContent='Хэмжээ / формат хэтэрсэн. Текстээ багасгана уу.';if(mark){newsSetDirty(true);updateNewsSaveLabel();}return false;}
        }
        function initRichEditor(){
            richSelection=null;richEditorInvalid=false;richEditorBaseline="";
            const editor=richEditorElement();if(!editor)return;
            try{richEditorBaseline=JSON.stringify(richFromDom(editor));}catch(_){richEditorInvalid=true;}
            editor.addEventListener('input',e=>{if(!e.isComposing)syncRichEditor();rememberRichSelection();});
            editor.addEventListener('compositionend',()=>syncRichEditor());
            editor.addEventListener('keyup',rememberRichSelection);editor.addEventListener('pointerup',rememberRichSelection);
            editor.addEventListener('paste',e=>{
                e.preventDefault();if(newsBusy)return;
                try{
                    const html=e.clipboardData?.getData('text/html')||'',text=e.clipboardData?.getData('text/plain')||'';
                    if(html.length>500000||text.length>15000)throw new Error('Paste limit.');
                    let safe='';
                    if(html){const tmp=document.createElement('template');tmp.innerHTML=html;safe=richBodyHtml(richFromDom(tmp.content));}
                    if(!safe&&text)safe=esc(text).replace(/\r\n?|\n/g,'<br>');
                    if(safe){document.execCommand('insertHTML',false,safe);syncRichEditor();rememberRichSelection();}
                }catch(_){showToast('Хуулсан текст хэт том эсвэл формат хэт төвөгтэй. Хэсэгчлэн оруулна уу.','warning');}
            });
            // Do not let drag-and-drop inject untrusted HTML or navigate away.
            editor.addEventListener('dragover',e=>e.preventDefault());editor.addEventListener('drop',e=>e.preventDefault());
            const toolbar=editor.previousElementSibling;
            toolbar.addEventListener('pointerdown',e=>{if(e.target.closest('[data-rich-command]')){rememberRichSelection();e.preventDefault();}});
            toolbar.addEventListener('click',e=>{
                const btn=e.target.closest('[data-rich-command]');if(!btn||newsBusy)return;
                const cmd=btn.dataset.richCommand;restoreRichSelection(editor);
                if(cmd==='createLink'){
                    if(window.getSelection()?.isCollapsed){showToast('Эхлээд холбоос болгох текстээ сонгоно уу.','warning');return;}
                    rememberRichSelection();const value=window.prompt('Холбоос (https://...)','https://');if(value===null)return;
                    const href=richSafeHref(value.trim());if(!href){showToast('Зөв HTTP/HTTPS холбоос оруулна уу.','warning');return;}
                    restoreRichSelection(editor);document.execCommand('createLink',false,href);
                }else if(['h2','h3','p','blockquote'].includes(cmd))document.execCommand('formatBlock',false,cmd);
                else {document.execCommand('styleWithCSS',false,false);document.execCommand(cmd,false,null);}
                syncRichEditor();rememberRichSelection();
            });
        }

        // V4.2: separate News/Drive API. League state and news drafts do not mix.
        const NEWS_CATEGORIES = ['Тойргийн тойм','Зарлал','Ярилцлага','Статистик','Бусад'];
        let newsDetailId = '', newsEntries = [], newsLoaded = false, newsError = '', newsLoading = false, newsFetchedAt = 0, newsRefreshAgain=false;
        let newsAdminEntries = [], newsAdminLoaded = false, newsAdminReady = false, newsAdminLoading = false, newsAdminError = '';
        let newsDraft = null, newsDirty = false, newsBusy = false, newsSaveAttempt = null;
        let newsEditorOpen=false, newsLibrarySearch='', newsLibraryFilter='all', newsAdminRequest=0;
        let newsShareConfigured=false,newsShareStatus='';
        const newsImageCache = new Map();
        const newsImageJobs = new Map();
        const newsPhotoObservers = new WeakMap();
        const newsUid = prefix => prefix+'_'+(globalThis.crypto?.randomUUID?.() || `${Date.now()}_${Math.random().toString(36).slice(2)}`).replace(/[^a-zA-Z0-9_-]/g,'');
        const newsDate = t => t ? new Intl.DateTimeFormat('mn-MN',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'Asia/Ulaanbaatar'}).format(new Date(t)) : '';
        const newsValidId = id => typeof id==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(id);
        function newsRoute(tab,id='') {return '#'+(tab==='stats'?'statistics':tab)+(['news','media'].includes(tab)&&id?'/'+id:'');}
        function setPublicRoute(tab,id='') {const hash=newsRoute(tab,id);const url='/'+location.search+hash;if(location.pathname!=='/'||location.hash!==hash)history.pushState(null,'',url);}
        async function newsPublicRequest(params) {
            const u=new URL(API_URL);Object.entries({...params,t:Date.now()}).forEach(([k,v])=>u.searchParams.set(k,v));
            const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),45000);
            try {const r=await fetch(u,{signal:controller.signal,credentials:'omit',redirect:'follow',cache:'no-store'});if(!r.ok)throw new Error('HTTP '+r.status);return requireOk(await r.json());}
            finally{clearTimeout(timer);}
        }
        async function refreshPublicNews(force=false) {
            if(newsLoading){if(force)newsRefreshAgain=true;return;}if(!force&&Date.now()-newsFetchedAt<40000)return;
            newsLoading=true;if(activeMainTab==='news'&&!newsLoaded)renderNewsContent();if(['schedule','home'].includes(activeMainTab)&&!newsLoaded)renderHomeNews();
            let changed=false;
            try {
                const r=await newsPublicRequest({news:'1'});
                if(r.newsVersion!==1||!Array.isArray(r.entries))throw new Error('Code.gs V2.2-г Deploy хийж, prepareNewsDrive ажиллуулна уу.');
                const next=r.entries.filter(a=>a.status==='published'&&newsValidId(a.id));
                changed=JSON.stringify(next)!==JSON.stringify(newsEntries)||!newsLoaded||!!newsError;
                newsEntries=next;newsLoaded=true;newsError=r.ready?'':'Мэдээний сан бэлтгэгдээгүй байна.';newsFetchedAt=Date.now();
            }catch(e){newsError=e.message||'Мэдээ татаж чадсангүй.';changed=true;newsFetchedAt=Date.now();}
            finally{newsLoading=false;if(activeMainTab==='news'&&(changed||!newsLoaded))renderNewsContent();if(['schedule','home'].includes(activeMainTab)&&(changed||!newsLoaded))renderHomeNews();if(newsRefreshAgain){newsRefreshAgain=false;refreshPublicNews(true);}recordTrafficView();}
        }
        function renderHomeNews(){
            const root=document.getElementById('homeNewsContent');if(!root)return;
            const list=newsEntries.slice(0,5);
            const notice=newsError?`<p class="news-muted">${esc(newsError)} <button type="button" class="news-button" onclick="refreshPublicNews(true)">Дахин татах</button></p>`:'';
            if(!list.length){root.innerHTML=notice||`<p class="news-muted">${newsLoaded?'Одоогоор нийтлэгдсэн мэдээ байхгүй.':'Мэдээ ачаалж байна…'}</p>`;return;}
            root.innerHTML=notice+list.map((a,i)=>`<a class="home-news-item ${i?'compact':'feature'} ${a.images?.length?'':'no-photo'}" href="${newsRoute('news',a.id)}" data-news-open="${esc(a.id)}">${a.images?.length?newsImageMarkup(a,a.images[0],false,true):''}<div style="min-width:0;display:grid;gap:5px"><span class="news-meta">${esc(a.category)}</span><h4>${esc(a.title)}</h4>${i===0&&a.summary?`<p class="news-muted">${esc(a.summary)}</p>`:''}<span class="news-muted">${esc(newsDate(a.publishedAt))}</span></div></a>`).join('');
            mountNewsImages(root);
        }
        function newsImageMarkup(a,img,admin=false,cover=false){
            if(!newsValidId(a.id)||!newsValidId(img?.id))return '';
            return `<div class="news-photo ${cover?'news-cover':''}"><img data-news-article="${esc(a.id)}" data-news-image="${esc(img.id)}" data-news-admin="${admin?'1':'0'}" alt="${esc(img.name||'Тоглолтын зураг')}" hidden><span class="news-photo-label">Зураг ачаалж байна…</span></div>`;
        }
        function mountNewsImages(root){
            if(!root)return;
            const load=async img=>{
                if(img.dataset.loading)return;img.dataset.loading='1';
                const article=img.dataset.newsArticle,image=img.dataset.newsImage,admin=img.dataset.newsAdmin==='1';
                const key=(admin?'admin:':'public:')+article+'/'+image;
                try {
                    let src=newsImageCache.get(key);
                    if(!src){
                        if(!newsImageJobs.has(key))newsImageJobs.set(key,(async()=>{
                            const r=admin?requireOk(await apiRequest('newsImageAdmin',{article,image})):await newsPublicRequest({newsImage:'1',article,image});
                            if(r.mime!=='image/jpeg'||typeof r.base64!=='string'||r.base64.length>540000||!/^[A-Za-z0-9+/]+={0,2}$/.test(r.base64))throw new Error('Invalid image');
                            const value='data:image/jpeg;base64,'+r.base64;
                            if(!admin){if(newsImageCache.size>=24)newsImageCache.delete(newsImageCache.keys().next().value);newsImageCache.set(key,value);}
                            return value;
                        })().finally(()=>newsImageJobs.delete(key)));
                        src=await newsImageJobs.get(key);
                    }
                    if(!img.isConnected)return;
                    img.onload=()=>{img.hidden=false;img.nextElementSibling.hidden=true;};
                    img.onerror=()=>{img.hidden=true;img.nextElementSibling.textContent='Зураг нээгдсэнгүй.';};
                    img.src=src;
                }catch(e){if(img.isConnected)img.nextElementSibling.textContent='Зураг татагдсангүй.';}
            };
            newsPhotoObservers.get(root)?.disconnect();
            const images=root.querySelectorAll('img[data-news-image]:not([data-loading])');
            if('IntersectionObserver' in window){const io=new IntersectionObserver(entries=>entries.forEach(e=>{if(e.isIntersecting){io.unobserve(e.target);const img=e.target.querySelector('img[data-news-image]');if(img)load(img);}}),{rootMargin:'160px'});images.forEach(img=>io.observe(img.parentElement));newsPhotoObservers.set(root,io);}
            else images.forEach(load);
        }
        function newsResults(a){
            if(!a.includeResults||!a.round)return '';
            const round=appState.rounds.find(r=>r.round===a.round);if(!round)return '<p class="news-muted">Холбогдох тойргийн хуваарь олдсонгүй.</p>';
            const ms=appState.matches.filter(m=>m.round===a.round).slice().sort((x,y)=>x.time.localeCompare(y.time));
            const done=ms.filter(m=>m.status==='finished'), scored={};
            // Use the same status as the league stats engine (supports legacy completed aliases only through normalization).
            for(const m of done){
                for(const g of m.goals||[])if(!g.isOwnGoal)scored[g.playerId]=(scored[g.playerId]||0)+1;
                for(const row of m.backfill||[])if(row.goals)scored[row.playerId]=(scored[row.playerId]||0)+row.goals;
            }
            const max=Math.max(0,...Object.values(scored)), leaders=Object.keys(scored).filter(id=>scored[id]===max).map(id=>appState.players.find(p=>p.id===id)?.name||'Тоглогч');
            const results=ms.map(m=>{const h=getTeamById(m.homeTeamId),v=getTeamById(m.awayTeamId);return `<div class="news-result"><span>${esc(h.emoji)} ${esc(h.name)}</span><strong>${esc(m.status==='postponed'?'Хойшилсон':m.status==='upcoming'?m.time:`${m.homeScore} : ${m.awayScore}`)}</strong><span>${esc(v.name)} ${esc(v.emoji)}</span></div>`;}).join('');
            return `<aside class="news-box news-results"><h3>${esc(round.title)} — хуваарь & үр дүн</h3><p class="news-muted">${esc(formatISOToMongolianDate(round.dateISO))} · ${done.length}/${ms.length} дууссан${synced?'':' · сүүлд татсан мэдээлэл'}</p>${results}<p class="news-muted">Өнжих: ${esc(getTeamById(round.resting).name)}</p>${done.length?`<p>Дууссан тоглолтын нийт гоол: <strong>${done.reduce((n,m)=>n+m.homeScore+m.awayScore,0)}</strong></p>`:''}${max?`<p>Бүртгэгдсэн гоолоор: <strong>${esc(leaders.join(', '))} — ${max} гоол</strong></p>`:''}<p class="news-muted">Үр дүнг одоогийн лигийн мэдээллээс автоматаар харуулж байна.</p><button type="button" class="news-button" onclick="openCalendarRound(${round.round})">Тойргийн хуваарь →</button></aside>`;
        }
        function renderNewsContent(){
            const root=document.getElementById('newsContent');if(!root)return;
            const notice=newsError?`<div class="news-box news-muted" role="status">${esc(newsError)} ${newsLoaded?'Сүүлд татсан мэдээг харуулж байна.':''} <button type="button" class="news-button" onclick="refreshPublicNews(true)">Дахин татах</button></div>`:'';
            if(!newsLoaded){root.innerHTML=notice||'<p class="news-muted">Мэдээ ачаалж байна…</p>';return;}
            if(newsDetailId){
                const a=newsEntries.find(x=>x.id===newsDetailId);
                if(!a){root.innerHTML=notice+'<div class="news-box"><p>Энэ мэдээ олдсонгүй эсвэл нийтлэгдээгүй байна.</p><button class="news-button" onclick="switchMainTab(\'news\')">← Бүх мэдээ</button></div>';return;}
                root.innerHTML=notice+`<article class="news-box news-article"><div class="news-actions"><button class="news-button" onclick="switchMainTab('news')">← Бүх мэдээ</button><button class="news-button news-primary" onclick="copyNewsLink()">Messenger / FB холбоос хуулах</button><button class="news-button" onclick="copyNewsLink()">Холбоос хуулах</button></div><div class="news-meta">${esc(a.category)}${a.round?' · '+a.round+'-р тойрог':''} · ${esc(newsDate(a.publishedAt))}</div><h1>${esc(a.title)}</h1>${a.summary?`<p class="news-lead">${esc(a.summary)}</p>`:''}${a.images?.length?newsImageMarkup(a,a.images[0],false,true):''}<div class="news-body ${Array.isArray(a.bodyRich)?'rich-body':''}">${articleBodyMarkup(a)}</div>${newsResults(a)}${(a.images||[]).slice(1).map(img=>newsImageMarkup(a,img)).join('')}</article>`;
                mountNewsImages(root);return;
            }
            root.innerHTML=notice+(newsEntries.length?`<div class="news-grid">${newsEntries.map((a,i)=>`<article class="news-box news-card ${i===0?'news-feature':''}"><a href="${newsRoute('news',a.id)}" class="news-card-link" data-news-open="${esc(a.id)}">${a.images?.length?newsImageMarkup(a,a.images[0],false,true):''}<div class="news-card-text"><div class="news-meta">${esc(a.category)}${a.round?' · '+a.round+'-р тойрог':''} · ${esc(newsDate(a.publishedAt))}</div><h3>${esc(a.title)}</h3>${a.summary?`<p class="news-muted">${esc(a.summary)}</p>`:''}<span class="news-more">Дэлгэрэнгүй унших →</span></div></a></article>`).join('')}</div>`:'<div class="news-box news-muted">Одоогоор нийтэлсэн мэдээ байхгүй байна.</div>');
            mountNewsImages(root);
        }
        async function openNewsArticle(id) {
            if (!newsValidId(id)) return;
            newsDetailId=id;
            switchMainTab('news',false);
            setPublicRoute('news',id);
            window.scrollTo({top:0,behavior:'smooth'});
            const article = newsEntries.find(item => item.id === id && item.status === 'published');
            if (!article || !newsShareId(id)) return;
            const path = '/news/' + id + '.html';
            try {
                await readPublishedNewsPage(article, new URL(path, location.origin).href, AbortSignal.timeout(5000));
                if (activeMainTab === 'news' && newsDetailId === id && location.hash === newsRoute('news',id)) {
                    history.replaceState(null,'',path);
                }
            } catch (_) {}
        }
        const NEWS_SHARE_ORIGIN='https://football.suu.mn';
        const newsShareId=id=>typeof id==='string'&&/^news_[A-Za-z0-9_-]{1,95}$/.test(id);
        const newsShareUrl=a=>NEWS_SHARE_ORIGIN+'/news/'+a.id+'.html';
        async function readPublishedNewsPage(article,url,signal) {
            const res = await fetch(url,{signal,credentials:'omit',cache:'no-store'});
            if (!res.ok) throw new Error('Pending');
            const doc = new DOMParser().parseFromString(await res.text(),'text/html');
            const meta = name => doc.querySelector('meta[property="' + name + '"]')?.content;
            if (doc.querySelector('meta[name="suu-news-version"]')?.content !== article.revision + '-' + article.updatedAt ||
                doc.querySelector('meta[name="suu-share-format"]')?.content !== '1' ||
                meta('og:url') !== newsShareUrl(article) || !meta('og:title') || !meta('og:description') ||
                meta('og:image:type') !== 'image/jpeg') throw new Error('Pending');
            return doc;
        }
        let newsShareChecking=false;
        async function putNewsClipboard(url,message){try{await navigator.clipboard.writeText(url);showToast(message,'success');}catch(_){window.prompt('Холбоосыг хуулна уу',url);}}
        async function copyNewsLink(article){
            const a=article||newsEntries.find(x=>x.id===newsDetailId);
            if(!a||a.status!=='published'||!newsShareId(a.id)||newsShareChecking)return;
            const url=newsShareUrl(a),controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
            newsShareChecking=true;
            showToast('Messenger холбоос бэлэн эсэхийг шалгаж байна…');
            try{
                const doc=await readPublishedNewsPage(a,url,controller.signal);
                const cover=doc.querySelector('meta[property="og:image"]')?.content;
                const expected=a.images?.length?NEWS_SHARE_ORIGIN+'/news/'+a.id+'/cover-'+a.images[0].id+'.jpg':NEWS_SHARE_ORIGIN+'/preview.jpg';
                if(cover!==expected)throw new Error('Pending');
                const im=await fetch(cover+'?suu_check='+Date.now(),{method:'HEAD',signal:controller.signal,credentials:'omit',cache:'no-store'});
                if(!im.ok||!/^image\//i.test(im.headers.get('content-type')||''))throw new Error('Cover pending');
                await putNewsClipboard(url,'Зурагтай Messenger / Facebook холбоос хуулагдлаа.');
            }catch(_){showToast('Зурагтай холбоос бэлэн болоогүй байна. GitHub Pages нийтлэгдсэний дараа дахин шалгана уу.','warning');}
            finally{clearTimeout(timer);newsShareChecking=false;}
        }
        function copySavedNewsShare(){
            if(!canManageNews()||newsDirty||newsBusy){showToast('Эхлээд мэдээг хадгална уу.','warning');return;}
            const a=newsAdminEntries.find(x=>x.id===newsDraft?.id);
            if(a?.status==='published')copyNewsLink(a);else showToast('Нийтэлсэн мэдээний холбоосыг хуулна.','warning');
        }
        function newsSetDirty(v){newsDirty=!!v;const b=document.getElementById('unsavedIndicator');if(b)b.classList.toggle('hidden',!(newsDirty||hasUnsavedChanges));}
        function resetNewsAdmin(){newsAdminRequest++;newsAdminLoading=false;newsEditorOpen=false;newsLibrarySearch='';newsLibraryFilter='all';newsShareConfigured=false;newsShareStatus='';richSelection=null;richEditorInvalid=false;richEditorBaseline='';newsAdminEntries=[];newsAdminLoaded=false;newsAdminReady=false;newsAdminError='';newsDraft=null;newsSaveAttempt=null;newsSetDirty(false);const root=document.getElementById('newsAdminContent');if(root)root.innerHTML='';}
        function newNewsDraft(){return {id:newsUid('news'),revision:0,title:'',summary:'',body:'',category:NEWS_CATEGORIES[0],round:0,includeResults:true,status:'draft',images:[]};}
        function newsWorkspaceTop(){const w=document.getElementById('adminWorkspace');if(w)w.scrollTop=0;}
        async function loadNewsAdmin(force=false){
            if(!canManageNews()||!adminDraft||newsAdminLoading||newsBusy||newsEditorOpen||(!force&&newsAdminLoaded))return;
            const token=currentUser.token,request=++newsAdminRequest;
            const valid=()=>request===newsAdminRequest&&currentUser?.token===token&&!!adminDraft;
            newsAdminLoading=true;newsAdminError='';renderNewsAdmin();
            try{
                const r=requireOk(await apiRequest('newsList'));
                if(!valid())return;
                if(r.newsVersion!==1||!Array.isArray(r.entries))throw new Error('Code.gs V2.5 шаардлагатай.');
                newsAdminEntries=r.entries.filter(a=>a&&newsValidId(a.id));
                newsShareConfigured=r.newsShareVersion===1&&r.newsShareConfigured===true;
                newsShareStatus=String(r.newsShareStatus||'');newsAdminLoaded=true;
                newsAdminReady=r.ready===true&&r.newsRichVersion===1;
                newsAdminError=r.newsRichVersion!==1?'Rich Text-д Code.gs V2.4 буюу түүнээс шинэ хувилбар шаардлагатай. Одоо ашиглаж буй deployment-ээ шинэчилнэ үү.':newsAdminReady?'':'prepareNewsDrive функцийг ажиллуулна уу.';
            }catch(e){if(valid()){newsAdminReady=false;newsAdminError=/Unknown action/i.test(e.message||'')?'Сервер мэдээний хүсэлтийг танихгүй байна. Code.gs V2.5-ийг одоо ашиглаж буй deployment-д New version болгож нийтлээд дахин шалгана уу.':(e.message||'Мэдээний сан холбогдсонгүй.');}}
            finally{if(valid()){newsAdminLoading=false;renderNewsAdmin();}}
        }
        function renderNewsLibraryRows(){
            const rows=document.getElementById('newsLibraryRows'),count=document.getElementById('newsLibraryCount');if(!rows||!count)return;
            const q=newsLibrarySearch.trim().toLocaleLowerCase('mn');
            const entries=newsAdminEntries.filter(a=>(newsLibraryFilter==='all'||a.status===newsLibraryFilter)&&(!q||[a.title,a.summary,a.category].some(v=>String(v||'').toLocaleLowerCase('mn').includes(q)))).sort((a,b)=>Number(b.updatedAt||0)-Number(a.updatedAt||0));
            count.textContent=`${entries.length} / ${newsAdminEntries.length} мэдээ`;
            if(!newsAdminLoaded&&!newsAdminEntries.length){rows.innerHTML=`<p class="news-muted">${newsAdminLoading?'Мэдээний жагсаалтыг ачаалж байна…':'Мэдээний жагсаалт хараахан татагдаагүй.'}</p>`;return;}
            if(!entries.length){rows.innerHTML=`<p class="news-muted">${newsAdminEntries.length?'Хайлтад тохирох мэдээ байхгүй.':'Мэдээ байхгүй байна. + Шинэ мэдээ товчоор эхэлнэ үү.'}</p>`;return;}
            rows.innerHTML=entries.map(a=>`<div class="news-library-row"><div><strong>${esc(a.title||'Гарчиггүй мэдээ')}</strong><div class="news-library-meta"><span>${a.status==='published'?'● Нийтэлсэн':'○ Ноорог'}</span><span>${esc(a.category||'')}</span>${a.round?`<span>${esc(a.round)}-р тойрог</span>`:''}<span>${esc(newsDate(a.updatedAt||a.publishedAt))}</span></div></div><button type="button" class="news-button news-primary" data-news-edit="${esc(a.id)}" aria-label="${esc((a.title||'Мэдээ')+' — Засах')}" ${!newsAdminReady||newsAdminLoading?'disabled':''}>✎ Засах</button></div>`).join('');
        }
        function renderNewsAdmin(){
            const root=document.getElementById('newsAdminContent');if(!root||!canManageNews())return;
            if(!newsEditorOpen||!newsDraft||!newsAdminReady){
                const total=newsAdminEntries.length,published=newsAdminEntries.filter(a=>a.status==='published').length;
                root.innerHTML=aiExportMarkup()+`<div class="news-box news-admin-list"><div class="news-actions"><h3>Мэдээний сан</h3><button type="button" class="news-button news-primary" onclick="selectNewsDraft('')" ${!newsAdminReady||newsAdminLoading?'disabled':''}>+ Шинэ мэдээ</button></div><p class="news-muted">Нийт ${total} · Нийтэлсэн ${published} · Ноорог ${total-published}</p><div class="news-library-controls"><label>Мэдээ хайх<input id="newsLibrarySearch" class="news-field" type="search" placeholder="Гарчиг, ангиллаар хайх" value="${esc(newsLibrarySearch)}"></label><label>Төлөв<select id="newsLibraryFilter" class="news-field"><option value="all" ${newsLibraryFilter==='all'?'selected':''}>Бүх мэдээ</option><option value="published" ${newsLibraryFilter==='published'?'selected':''}>Нийтэлсэн</option><option value="draft" ${newsLibraryFilter==='draft'?'selected':''}>Ноорог</option></select></label></div><div class="news-actions"><span id="newsLibraryCount" class="news-library-count"></span><button type="button" class="news-button" onclick="loadNewsAdmin(true)" ${newsAdminLoading?'disabled':''}>↻ ${newsAdminLoading?'Ачаалж байна…':'Жагсаалт шинэчлэх'}</button></div>${newsAdminError?`<div role="alert" class="news-library-error">${esc(newsAdminError)}${total?'<p class="news-muted">Өмнө татсан жагсаалт. Дахин холбогдох хүртэл засварлахгүй.</p>':''}</div>`:''}<div id="newsLibraryRows" class="news-library-list" aria-live="polite"></div></div><div class="news-box"><strong>Messenger / Facebook thumbnail</strong><p class="news-muted">${newsShareConfigured?'Нийтэлсэн мэдээний холбоос, нүүр зураг GitHub-д автоматаар үүснэ.':'Зурагтай холбоосын тохиргоог Code.gs V2.5 болон prepareMessengerShare-аар хийнэ.'}</p>${newsShareStatus?`<p class="news-muted">${esc(newsShareStatus)}</p>`:''}</div>`;
                renderNewsLibraryRows();if(exportOpen)changeAiExport();updateNewsSaveLabel();return;
            }
            const a=newsDraft;
            root.innerHTML=`<div class="news-box news-library-editor-head"><button type="button" class="news-button" onclick="backToNewsLibrary()">← Мэдээний жагсаалт</button><span class="news-library-count">${a.revision?'Хадгалсан мэдээ засах':'Шинэ мэдээ бичих'}</span></div>${a.revision&&a.status==='published'?'<div class="news-library-share"><strong>Messenger / Facebook thumbnail</strong><button type="button" class="news-button" onclick="copySavedNewsShare()">Зурагтай холбоос шалгах / хуулах</button></div>':''}
            <div class="news-box news-form"><h3>${a.revision?'Мэдээ засах':'Шинэ мэдээ'}</h3><label>Гарчиг *<input class="news-field" maxlength="180" data-news-field="title" value="${esc(a.title)}" placeholder="Мэдээний гарчиг"></label><label>Товч агуулга<textarea class="news-field" rows="3" maxlength="600" data-news-field="summary" placeholder="Мэдээний товч оршил">${esc(a.summary)}</textarea></label>${richEditorMarkup(a)}<div class="news-form-grid"><label>Ангилал<select class="news-field" data-news-field="category">${NEWS_CATEGORIES.map(c=>`<option ${a.category===c?'selected':''}>${esc(c)}</option>`).join('')}</select></label><label>Холбогдох тойрог<select class="news-field" data-news-field="round"><option value="0">Тойрог сонгохгүй</option>${appState.rounds.map(r=>`<option value="${r.round}" ${a.round===r.round?'selected':''}>${esc(r.title)}</option>`).join('')}${a.round&&!appState.rounds.some(r=>r.round===a.round)?`<option selected value="${a.round}">${a.round}-р тойрог (олдсонгүй)</option>`:''}</select></label></div><label class="news-check"><input type="checkbox" data-news-field="includeResults" ${a.includeResults?'checked':''}> Тойргийн үр дүн, гоолын статистик автоматаар хавсаргах</label><label>Төлөв<select class="news-field" data-news-field="status"><option value="draft" ${a.status==='draft'?'selected':''}>Ноорог — зөвхөн админ</option><option value="published" ${a.status==='published'?'selected':''}>Нийтэлсэн — бүх хэрэглэгч</option></select></label><div><h4>Мэдээний зураг (${a.images.length}/4)</h4><p class="news-muted">Эхний зураг нь нүүр зураг болно. JPG, PNG, WebP файлыг автоматаар жижигрүүлж JPEG болгоно.</p><div class="news-admin-images">${a.images.map((img,i)=>`<div class="news-image-edit">${img.base64?`<div class="news-photo"><img src="data:image/jpeg;base64,${img.base64}" alt="${esc(img.name)}"></div>`:newsImageMarkup(a,img,true)}<div class="news-actions"><span class="news-muted">${i===0?'Нүүр зураг':'Зураг '+(i+1)}</span>${i>0?`<button type="button" class="news-button" data-news-cover="${esc(img.id)}">Нүүр</button>`:''}<button type="button" class="news-button news-danger" data-news-remove="${esc(img.id)}">Устгах</button></div></div>`).join('')}</div><label class="news-file-label">+ Зураг сонгох<input id="newsFileInput" type="file" accept="image/jpeg,image/png,image/webp" multiple ${a.images.length>=4?'disabled':''}></label></div><div class="news-actions"><span class="news-muted">${a.revision?'Хадгалсан хувилбар: '+a.revision:'Хадгалаагүй шинэ мэдээ'}</span>${a.revision?'<button type="button" class="news-button news-danger" onclick="deleteCurrentNews()">Мэдээ устгах</button>':''}</div><p class="news-muted">Доорх үндсэн хадгалах товчоор мэдээг хадгална. Тоглолтын засвар өөрийн цэсний мастер товчоор хадгалагдана.</p></div>`;
            mountNewsImages(root);
            if(currentUser?.role!=='superadmin')root.querySelector('button[onclick="deleteCurrentNews()"]')?.remove();
            initRichEditor();
            updateNewsSaveLabel();
        }
        function updateNewsSaveLabel(){const b=document.getElementById('masterSaveBtn');if(!b||saving)return;if(activeAdminSubTab==='news'){b.disabled=newsBusy||!newsAdminReady||!newsEditorOpen||richEditorInvalid;b.textContent=!newsEditorOpen?'Мэдээ сонгоно уу':newsBusy?'Мэдээ боловсруулж байна…':newsDraft?.status==='published'?'📰 Мэдээг нийтлэх / хадгалах':'💾 Ноорог хадгалах';}else if(activeAdminSubTab==='media'){b.disabled=!mediaEditor||mediaSaving||mediaAdminLoading;b.textContent=mediaSaving?'Хадгалж байна…':'💾 LIVE тохиргоог хадгалах';}else if(activeAdminSubTab==='traffic'&&!hasUnsavedChanges){b.disabled=true;b.textContent='Зөвхөн харах';}else{b.disabled=false;b.textContent='Хадгалах';}}
        function selectNewsDraft(id){
            if(newsBusy||newsAdminLoading||!newsAdminReady||!canManageNews())return;
            const item=id?newsAdminEntries.find(a=>a.id===id):null;
            if(id&&!item){showToast('Мэдээ олдсонгүй. Жагсаалтаа шинэчилнэ үү.','warning');return;}
            const change=()=>{newsDraft=item?JSON.parse(JSON.stringify(item)):newNewsDraft();newsEditorOpen=true;newsSaveAttempt=null;newsSetDirty(false);renderNewsAdmin();newsWorkspaceTop();};
            if(newsDirty)askConfirmation('Хадгалаагүй мэдээ байна','Одоогийн мэдээг хадгалалгүй солих уу?','Солих',change);else change();
        }
        function backToNewsLibrary(){
            if(newsBusy||!canManageNews())return;
            const change=()=>{newsEditorOpen=false;newsDraft=null;newsSaveAttempt=null;richEditorInvalid=false;newsSetDirty(false);renderNewsAdmin();newsWorkspaceTop();loadNewsAdmin(true);};
            if(newsDirty)askConfirmation('Хадгалаагүй мэдээ байна','Өөрчлөлтөө хадгалалгүй жагсаалт руу буцах уу?','Хадгалахгүй буцах',change);else change();
        }
        function updateNewsField(el){if(!newsDraft||newsBusy)return;const key=el.dataset.newsField;if(!['title','summary','body','category','round','includeResults','status'].includes(key))return;newsDraft[key]=el.type==='checkbox'?el.checked:key==='round'?Number(el.value):el.value;newsSaveAttempt=null;newsSetDirty(true);updateNewsSaveLabel();}
        function updateNewsImage(id,cover){if(!newsDraft||newsBusy)return;if(richEditorInvalid){showToast('Эхлээд мэдээний хэмжээг багасгана уу.','warning');return;}const i=newsDraft.images.findIndex(x=>x.id===id);if(i<0)return;const [img]=newsDraft.images.splice(i,1);if(cover)newsDraft.images.unshift(img);newsSaveAttempt=null;newsSetDirty(true);renderNewsAdmin();}
        async function resizeNewsPhoto(file){
            if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>16*1024*1024)throw new Error('JPG, PNG эсвэл WebP зураг (16 MB хүртэл) сонгоно уу.');
            const url=URL.createObjectURL(file);
            try{const image=new Image();await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(new Error('Зураг нээгдсэнгүй.'));image.src=url;});if(image.naturalWidth*image.naturalHeight>50000000)throw new Error('Зургийн хэмжээ хэт том.');
                let scale=Math.min(1,1280/Math.max(image.naturalWidth,image.naturalHeight));const canvas=document.createElement('canvas');let result='';
                for(let attempt=0;attempt<6;attempt++){
                    canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));const ctx=canvas.getContext('2d');ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);
                    result=canvas.toDataURL('image/jpeg',Math.max(.52,.86-attempt*.07)).split(',')[1];if(result&&result.length<=Math.floor(400000/3)*4)return {id:newsUid('img'),name:(file.name||'photo.jpg').slice(0,120),base64:result};scale*=.8;
                }throw new Error('Зургийг багасгаж чадсангүй.');
            }finally{URL.revokeObjectURL(url);}
        }
        async function addNewsPhotos(files){
            if(!newsDraft||newsBusy||!canManageNews())return;
            if(richEditorInvalid){showToast('Эхлээд мэдээний хэмжээг багасгана уу.','warning');return;}
            const allowed=4-newsDraft.images.length;if(files.length>allowed){showToast(`Дээд тал нь 4 зураг. ${allowed} зураг нэмж болно.`,'warning');return;}
            newsBusy=true;updateNewsSaveLabel();const draft=newsDraft;document.getElementById('newsAdminContent').inert=true;
            try{for(const file of files){draft.images.push(await resizeNewsPhoto(file));newsSetDirty(true);newsSaveAttempt=null;}}
            catch(e){showToast(e.message,'error');}finally{newsBusy=false;document.getElementById('newsAdminContent').inert=false;renderNewsAdmin();}
        }
        async function saveNews(){
            if(newsBusy||saving||!canManageNews()||!newsAdminReady||!newsEditorOpen||!newsDraft)return;
            if(!syncRichEditor(false)){showToast('Мэдээний хэмжээ эсвэл формат хэтэрсэн.','warning');return;}
            if(!newsDraft.title.trim()||!newsDraft.body.trim()){showToast('Гарчиг, дэлгэрэнгүй мэдээг бичнэ үү.','warning');return;}
            const article=JSON.parse(JSON.stringify(newsDraft));const signature=JSON.stringify(article);
            if(!newsSaveAttempt||newsSaveAttempt.signature!==signature)newsSaveAttempt={signature,id:newsUid('ns')};
            newsBusy=true;updateNewsSaveLabel();document.getElementById('newsAdminContent').inert=true;document.getElementById('adminSubTabs').inert=true;
            try{const r=requireOk(await apiRequest('newsSaveRich',{article,baseRevision:article.revision||0,saveId:newsSaveAttempt.id}));if(r.newsVersion!==1||r.newsRichVersion!==1||!r.article)throw new Error('Rich Text хадгалалтын хариу буруу байна. Code.gs V2.4-ийг шалгана уу.');newsDraft=r.article;newsSaveAttempt=null;newsSetDirty(false);newsAdminEntries=[r.article,...newsAdminEntries.filter(x=>x.id!==r.article.id)];newsEditorOpen=false;newsLibrarySearch='';newsLibraryFilter='all';newsDraft=null;showToast(r.article.status==='published'?'Мэдээ нийтлэгдлээ. Зурагтай холбоос GitHub Pages шинэчлэгдсэний дараа бэлэн болно.':'Ноорог хадгалагдлаа.');await refreshPublicNews(true);}
            catch(e){showToast('Мэдээ хадгалагдаагүй: '+e.message,'error');newsSetDirty(true);}
            finally{newsBusy=false;document.getElementById('newsAdminContent').inert=false;document.getElementById('adminSubTabs').inert=false;renderNewsAdmin();if(!newsEditorOpen)newsWorkspaceTop();}
        }
        function deleteCurrentNews(){
            if(newsBusy||!newsDraft?.revision||currentUser?.role!=='superadmin')return;
            const a=newsDraft;askConfirmation('Мэдээ устгах уу?','Вебээс мэдээг устгана. Зургийн нөөц Drive-д үлдэнэ.','Устгах',async()=>{
                newsBusy=true;updateNewsSaveLabel();document.getElementById('newsAdminContent').inert=true;document.getElementById('adminSubTabs').inert=true;
                try{requireOk(await apiRequest('newsDelete',{id:a.id,baseRevision:a.revision}));newsAdminEntries=newsAdminEntries.filter(x=>x.id!==a.id);newsEditorOpen=false;newsDraft=null;newsSetDirty(false);newsSaveAttempt=null;showToast('Мэдээ устгагдлаа.');await refreshPublicNews(true);}
                catch(e){showToast(e.message,'error');}finally{newsBusy=false;document.getElementById('newsAdminContent').inert=false;document.getElementById('adminSubTabs').inert=false;renderNewsAdmin();if(!newsEditorOpen)newsWorkspaceTop();}
            });
        }


        // V4.9.6: aggregate-only first-party counter. No Google Analytics, user IDs, cookies or event profiles.
        const TRAFFIC_PREF='fc_suu_traffic_optout_v1';
        const TRAFFIC_OLD_PREF='fc_suu_analytics_consent_v1';
        const TRAFFIC_LABELS={schedule:'Хуваарь',standings:'Байрын хүснэгт',scorers:'Мэргэн буучид',teams:'Баг & Тоглогчид',stats:'Статистик',calendar:'Календарь',news:'Мэдээ',guidelines:'Удирдамж'};
        const TRAFFIC_HOST=location.protocol==='https:'&&(location.hostname==='football.suu.mn'||(location.hostname==='glbdrkh.github.io'&&location.pathname.startsWith('/fc-suu-futsal-sheet/')));
        let trafficAuthResolved=false;
        let trafficReady=false,trafficLast='',trafficTimer=0,trafficOptOut=false;
        function trafficIsOptedOut(){
            try{const p=localStorage.getItem(TRAFFIC_PREF);return p==='1'||(p!=='0'&&localStorage.getItem(TRAFFIC_OLD_PREF)==='no');}catch(_){return trafficOptOut;}
        }
        function trafficBlocked(){return trafficIsOptedOut()||navigator.globalPrivacyControl===true||navigator.doNotTrack==='1';}
        function trafficPublic(){
            if(!trafficAuthResolved){try{if(sessionStorage.getItem(SESSION_AUTH_KEY))return false;}catch(_){return false;}}
            return !isAdminPage&&trafficReady&&TRAFFIC_HOST&&apiConfigured()&&!trafficBlocked()&&!document.hidden&&!currentUser&&!/^#(?:score|admin)(?:$|\/)/i.test(location.hash)&&['adminModal','loginModal'].every(id=>document.getElementById(id)?.classList.contains('hidden'));
        }
        function recordTrafficView(){
            if(activeMainTab==='media')return;
            clearTimeout(trafficTimer);
            if(!trafficPublic())return;
            // Coalesce duplicate SPA renders and never send URL, referrer, token or browser identifiers.
            trafficTimer=setTimeout(()=>{
                if(!trafficPublic())return;
                const section=Object.hasOwn(TRAFFIC_LABELS,activeMainTab)?activeMainTab:'schedule';
                let article='';
                if(section==='news'&&newsDetailId){
                    if(!newsEntries.some(a=>a.id===newsDetailId&&a.status==='published'))return;
                    article=newsDetailId;
                }
                const key=section+'|'+article;
                if(key===trafficLast)return;
                trafficLast=key;
                fetch(API_URL,{method:'POST',mode:'no-cors',credentials:'omit',referrerPolicy:'no-referrer',keepalive:true,headers:{'Content-Type':'text/plain;charset=UTF-8'},body:JSON.stringify({action:'trafficView',section,article})}).catch(()=>{});
            },250);
        }
        function initTrafficCounter(){
            trafficReady=true;
            const box=document.getElementById('trafficOptOut'),status=document.getElementById('trafficPrivacyStatus');
            function update(){box.checked=trafficBlocked();box.disabled=navigator.globalPrivacyControl===true||navigator.doNotTrack==='1';status.textContent=box.checked?'Таны үзэлтийг тооцохгүй.':'Зөвхөн ерөнхий үзэлтийн тоо бүртгэнэ.';}
            box.addEventListener('change',()=>{trafficOptOut=box.checked;try{localStorage.setItem(TRAFFIC_PREF,trafficOptOut?'1':'0');}catch(_){}trafficLast='';update();recordTrafficView();});
            window.addEventListener('storage',e=>{if(e.key===TRAFFIC_PREF||e.key===TRAFFIC_OLD_PREF){update();recordTrafficView();}});
            document.addEventListener('visibilitychange',()=>{if(!document.hidden)recordTrafficView();});
            update();recordTrafficView();
        }
        let trafficReportRequest=0;
        async function loadTrafficReport(){
            if(currentUser?.role!=='superadmin'||!adminDraft)return;
            const root=document.getElementById('trafficAdminContent'),token=currentUser.token,request=++trafficReportRequest;
            const valid=()=>request===trafficReportRequest&&currentUser?.role==='superadmin'&&currentUser.token===token&&!!adminDraft;
            root.innerHTML='<p class="news-muted">Хандалтын статистик ачаалж байна…</p>';
            try{
                const r=requireOk(await apiRequest('trafficReport'));
                if(!valid())return;
                if(r.trafficVersion!==1||!Array.isArray(r.days)||!Array.isArray(r.articles))throw new Error('Code.gs V2.7 шинэчилж Deploy хийнэ үү.');
                const num=n=>Number.isSafeInteger(n)&&n>=0?n.toLocaleString('mn-MN'):'0';
                const card=(label,n)=>`<div class="news-box"><p class="news-muted">${esc(label)}</p><strong style="font-size:24px;color:var(--news-accent)">${num(n)}</strong></div>`;
                const sections=Object.entries(TRAFFIC_LABELS).map(([id,label])=>[label,Number(r.sections?.[id])||0]).sort((a,b)=>b[1]-a[1]);
                const max=Math.max(1,...sections.map(x=>x[1]));
                root.innerHTML=`<div class="news-actions"><h3>Хандалтын статистик</h3><button type="button" class="news-button" id="trafficRefresh">↻ Шинэчлэх</button></div><p class="news-muted">Улаанбаатарын цагаар · Давтагдашгүй хэрэглэгч биш, хуудас/цэсийн үзэлт. Өнөөдөр оролцсон сүүлийн 7, 30 хоног. Google Analytics-ийн хуучин дата орохгүй.</p>
                    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(125px,1fr));gap:8px;margin:12px 0">${card('Өнөөдөр',r.today)}${card('Сүүлийн 7 хоног',r.week)}${card('Сүүлийн 30 хоног',r.month)}${card('Нийт үзэлт',r.total)}</div>
                    <div class="news-box" style="margin:12px 0"><h3>Цэсийн үзэлт — 30 хоног</h3>${sections.map(([label,n])=>`<div style="padding:7px 0"><div style="display:flex;justify-content:space-between;gap:8px"><span>${esc(label)}</span><strong>${num(n)}</strong></div><div style="height:6px;background:var(--news-border);border-radius:6px;overflow:hidden"><div style="height:100%;width:${Math.min(100,n/max*100)}%;background:var(--news-accent)"></div></div></div>`).join('')}</div>
                    <div class="news-box" style="margin:12px 0"><h3>Мэдээний үзэлт — 30 хоног (топ 20)</h3>${r.articles.length?r.articles.map(a=>`<div style="display:flex;justify-content:space-between;gap:10px;padding:8px 0;border-bottom:1px solid var(--news-border)"><span>${esc(a.title||'Нийтлэхээ больсон мэдээ')}</span><strong>${num(a.views)}</strong></div>`).join(''):'<p class="news-muted">Үзэлт бүртгэгдээгүй байна.</p>'}</div>
                    <div class="news-box"><h3>Өдрийн үзэлт — 30 хоног</h3>${r.days.slice().reverse().map(d=>`<div style="display:flex;justify-content:space-between;gap:8px;padding:5px 0;border-bottom:1px solid var(--news-border)"><span>${esc(d.date)}</span><strong>${num(d.views)}</strong></div>`).join('')}</div><p class="news-muted">Тоо нь ойролцоо: давтан үзэлт, робот, татгалзсан хэрэглэгч, сүлжээний тасалдал болон серверийн хязгаарлалтаас хамаарна.</p>`;
                document.getElementById('trafficRefresh')?.addEventListener('click',loadTrafficReport);
            }catch(e){if(valid()){root.innerHTML=`<p class="news-muted">${esc(e.message||'Статистик татаж чадсангүй.')}</p><button type="button" class="news-button" id="trafficRefresh">Дахин татах</button>`;document.getElementById('trafficRefresh')?.addEventListener('click',loadTrafficReport);}}
        }

        function renderAllViews() {
            if(isAdminPage){renderAdminDashboard();return;}
            renderSettingsTexts();
            renderHeaderAuth();
            switchMainTab(activeMainTab, false, preserveHiddenPublicTab);
            renderScheduleTab();
            renderStandingsTab();
            renderScorersTab();
            renderTeamsTab();
            if (document.getElementById("playerProfileDialog")?.open) renderPlayerProfile();
        }

        function youtubeVideo(value) {
          if (typeof value !== 'string' || value.length > 500) return null;
          const url = value.trim().match(/^https:\/\/(youtube\.com|www\.youtube\.com|m\.youtube\.com|youtu\.be|www\.youtube-nocookie\.com)\/([^?#\s]+)(?:\?([^#\s]*))?(?:#([^\s]*))?$/i);
          if (!url) return null;
          const host = url[1].toLowerCase(), path = url[2], query = (url[3] || '').split('&');
          const ids = path === 'watch' ? query.filter(part => part.startsWith('v=')) : [];
          let videoId;
          if (host === 'youtu.be') videoId = path;
          else if (path === 'watch' && host !== 'www.youtube-nocookie.com' && ids.length === 1) videoId = ids[0].slice(2);
          else videoId = path.match(host === 'www.youtube-nocookie.com' ? /^embed\/([^/]+)$/ : /^(?:embed|live|shorts)\/([^/]+)$/)?.[1];
          if (!/^[A-Za-z0-9_-]{11}$/.test(videoId || '')) return null;
          const time = [...query, url[4] || ''].find(part => /^(?:t|start)=/.test(part))?.split('=')[1] || '';
          const units = time.match(/^(?:(\d{1,3})h)?(?:(\d{1,4})m)?(?:(\d{1,6})s)?$/i);
          const seconds = /^\d{1,6}$/.test(time) ? Number(time) : units ?
            Number(units[1] || 0) * 3600 + Number(units[2] || 0) * 60 + Number(units[3] || 0) : 0;
          return {videoId, seconds:seconds <= 604800 ? seconds : 0};
        }

        function youtubeChannel(value) {
          if (typeof value !== 'string' || value.length > 200) return null;
          const url = value.trim();
          if (!url) return '';
          const path = url.match(/^https:\/\/(?:www\.|m\.)?youtube\.com\/(@[A-Za-z0-9_.-]{3,100}|channel\/UC[A-Za-z0-9_-]{22}|(?:c|user)\/[A-Za-z0-9_.-]{1,100})\/?$/i)?.[1];
          return path ? 'https://www.youtube.com/' + path : null;
        }

        const mediaTabs = {live:'Шууд дамжуулалт',archive:'Бичлэгүүд'};
        const broadcastLabels = {upcoming:'Удахгүй',live:'LIVE',finished:'Дууссан'};
        let mediaTab = 'live', publicMedia = null, publicMediaError = '', publicMediaFetched = 0, publicMediaBusy = false;
        let adminMedia = null, mediaAdminLoading = false, mediaAdminError = '', mediaSaving = false, mediaDirty = false;
        let mediaEditor = null, mediaSaveAttempt = null;

        function youtubeWatch(id, seconds = 0) {
            return 'https://www.youtube.com/watch?v=' + encodeURIComponent(id) + (seconds ? '&t=' + seconds + 's' : '');
        }

        function mediaLink(url, label) {
            return `<a class="news-button" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)} ↗</a>`;
        }

        function mediaDate(value) {
            return new Intl.DateTimeFormat('mn-MN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Ulaanbaatar'}).format(value);
        }

        function mediaMatchName(match) {
            return getTeamById(match.homeTeamId).name + ' – ' + getTeamById(match.awayTeamId).name;
        }

        function matchesInMediaRound(round) {
            return appState.matches.filter(match=>match.round===round).sort((a,b)=>a.time.localeCompare(b.time)||a.id.localeCompare(b.id));
        }

        function setMediaTab(tab, updateUrl=true) {
            if (!Object.hasOwn(mediaTabs,tab)) return;
            mediaTab=tab;
            if(updateUrl)setPublicRoute('media',tab);
            renderPublicMedia();
        }

        async function refreshPublicMedia(force=false) {
            if (publicMediaBusy || serverApiVersion!==2 || (!force && Date.now()-publicMediaFetched<40000)) return;
            if (serverMediaVersion!==1) {
                if (!publicMedia) {
                    publicMediaError='Дамжуулалтын мэдээлэл одоогоор боломжгүй байна.';
                    renderPublicMedia();
                }
                return;
            }
            publicMediaBusy=true;
            try {
                const result=await newsPublicRequest({media:'1'});
                if(result.mediaVersion!==1 || !result.media) throw new Error('Media API unavailable');
                publicMedia=result.media;
                publicMediaError='';
            } catch (_) {
                publicMediaError='Дамжуулалтын мэдээллийг шинэчилж чадсангүй.';
            } finally {
                publicMediaBusy=false;
                publicMediaFetched=Date.now();
                if(activeMainTab==='media')renderPublicMedia();
            }
        }

        function mediaListCard(item, detail, extras='') {
            const thumbnail='https://i.ytimg.com/vi/'+encodeURIComponent(item.videoId)+'/mqdefault.jpg';
            return `<article class="news-box media-card"><img src="${esc(thumbnail)}" alt="" loading="lazy" width="320" height="180">
                <div><h4>${esc(item.title)}</h4><p class="news-muted">${esc(detail)}</p>
                ${mediaLink(youtubeWatch(item.videoId),'YouTube дээр үзэх')}${extras}</div></article>`;
        }

        function renderPublicMedia() {
            const tabs=document.getElementById('mediaTabs');
            tabs.querySelectorAll('button').forEach(btn=>btn.setAttribute('aria-pressed',String(btn.dataset.mediaTab===mediaTab)));
            const player=document.getElementById('mediaPlayer'), content=document.getElementById('mediaContent');
            const status=document.getElementById('mediaLoadStatus');
            status.textContent=publicMediaError || (!publicMedia?'Дамжуулалтын мэдээлэл ачаалж байна…':'');
            status.hidden=!status.textContent;
            const broadcasts=publicMedia?.broadcasts||[];
            const recent=(a,b)=>b.startsAt-a.startsAt || a.id.localeCompare(b.id);
            const now=serverNow();
            const upcoming=broadcasts.filter(item=>item.status==='upcoming');
            const current=mediaTab==='live' && (broadcasts.filter(item=>item.status==='live').sort(recent)[0] ||
                upcoming.filter(item=>item.startsAt>=now).sort((a,b)=>recent(b,a))[0] || upcoming.sort(recent)[0] ||
                broadcasts.filter(item=>item.status==='finished').sort(recent)[0]);
            const videoId=/^[A-Za-z0-9_-]{11}$/.test(current?.videoId||'') ? current.videoId : '';
            if (player.dataset.video!==videoId) {
                player.replaceChildren();
                player.dataset.video=videoId;
                if(videoId){
                    const iframe=document.createElement('iframe');
                    iframe.src='https://www.youtube-nocookie.com/embed/'+videoId;
                    iframe.title='SUU FC — YouTube';
                    iframe.loading='lazy';
                    iframe.allow='encrypted-media; picture-in-picture';
                    iframe.allowFullscreen=true;
                    player.append(iframe);
                }
            }
            player.hidden=!videoId;
            const channel=publicMedia?.channelUrl ? mediaLink(publicMedia.channelUrl,'YouTube суваг') : '';
            if (mediaTab==='live') {
                if (!current) {
                    content.innerHTML=publicMedia ? `<div class="news-box"><p>Одоогоор дамжуулалт тохируулаагүй байна.</p>${channel}</div>` : '';
                    return;
                }
                const schedule=matchesInMediaRound(current.round).map(match=>{
                    const score=['live','finished'].includes(match.status) ? match.homeScore+'–'+match.awayScore+(match.status==='live'?' · LIVE':' · FT') :
                        match.status==='postponed' ? 'Хойшилсон' : match.time;
                    return `<li><span>${esc(mediaMatchName(match))}</span><strong>${esc(score)}</strong></li>`;
                }).join('');
                content.innerHTML=`<article class="news-box"><div class="news-actions"><h3>${esc(current.title)}</h3>
                    <span class="schedule-state-label ${current.status==='live'?'schedule-state-live':''}">${esc(broadcastLabels[current.status])}</span></div>
                    <p class="news-muted">${current.round}-р тойрог · ${esc(mediaDate(current.startsAt))}</p>
                    <ul class="media-match-list">${schedule}</ul><div class="news-actions">${videoId?mediaLink(youtubeWatch(videoId),'YouTube дээр үзэх'):''}${channel}</div></article>`;
            } else {
                const groups=new Map();
                for(const item of broadcasts.filter(item=>item.status==='finished').sort(recent)){
                    if(!groups.has(item.round))groups.set(item.round,[]);
                    const links=matchesInMediaRound(item.round).filter(match=>Object.hasOwn(item.timestamps,match.id)).map(match=>{
                        const seconds=item.timestamps[match.id];
                        return mediaLink(youtubeWatch(item.videoId,seconds),mediaMatchName(match)+' · '+SuuV51.clockText(seconds));
                    }).join('');
                    groups.get(item.round).push(mediaListCard(item,mediaDate(item.startsAt),links?`<div class="news-actions media-time-links">${links}</div>`:''));
                }
                content.innerHTML=[...groups].map(([round,cards])=>`<section class="media-round"><h3>${round}-р тойрог</h3>${cards.join('')}</section>`).join('') ||
                    (publicMedia?'<div class="news-box"><p>Нийтэлсэн бичлэг алга.</p></div>':'');
            }
        }

        function resetMediaAdmin() {
            adminMedia=null; mediaAdminError=''; mediaEditor=null; mediaDirty=false; mediaSaveAttempt=null;
        }

        async function loadMediaAdmin({discard=false}={}) {
            if(currentUser?.role!=='superadmin'||mediaAdminLoading||mediaSaving||(!discard&&mediaDirty))return;
            const token=currentUser.token;
            mediaAdminLoading=true;
            mediaAdminError='';
            renderMediaAdmin();
            try {
                const result=requireOk(await apiRequest('mediaAdmin'));
                if(result.mediaVersion!==1 || !result.media)throw new Error('LIVE удирдлагад Backend V3.0 шаардлагатай.');
                if(currentUser?.token!==token||!adminDraft)return;
                adminMedia=result.media;
                if(discard){mediaEditor=null;mediaDirty=false;mediaSaveAttempt=null;}
            } catch(error) {
                if(currentUser?.token===token)mediaAdminError=error.message;
            } finally {
                mediaAdminLoading=false;
                if(activeAdminSubTab==='media'&&adminDraft)renderMediaAdmin();
            }
        }

        function discardMediaDraft(onAccept) {
            if(mediaDirty)askConfirmation('LIVE тохиргоог хадгалаагүй байна','Өөрчлөлтөө хадгалалгүй үргэлжлүүлэх үү?','Хадгалахгүй',onAccept);
            else onAccept();
        }

        function openMediaEditor(kind,id='') {
            if(mediaSaving||!adminMedia||mediaAdminLoading||currentUser?.role!=='superadmin'||!['broadcast','channel'].includes(kind))return;
            discardMediaDraft(()=>{
                const prior=adminMedia.broadcasts.find(item=>item.id===id);
                const round=prior?.round??appState.rounds.find(item=>item.dateISO>=todayISO())?.round??appState.rounds[0]?.round;
                const local=prior?.startsAt?new Date(prior.startsAt+8*3600000).toISOString().slice(0,16):'';
                mediaEditor=kind==='channel'?{kind,channelUrl:adminMedia.channelUrl}:{
                    kind,id:prior?.id||'media_'+crypto.randomUUID(),title:prior?.title||'',round,
                    videoUrl:prior?youtubeWatch(prior.videoId):'',status:prior?.status||'upcoming',
                    date:local.slice(0,10)||appState.rounds.find(item=>item.round===round)?.dateISO||'',
                    time:local.slice(11),timestamps:{...(prior?.timestamps||{})},
                    published:prior?.published??false
                };
                mediaDirty=false; mediaSaveAttempt=null;
                renderMediaAdmin();
            });
        }

        function renderMediaAdmin() {
            const root=document.getElementById('mediaAdminContent');
            if(!root||currentUser?.role!=='superadmin')return;
            if(!adminMedia) {
                root.innerHTML=mediaAdminLoading?'<p role="status">LIVE мэдээллийг ачаалж байна…</p>':
                    `<div class="news-box"><p>${esc(mediaAdminError||'LIVE мэдээлэл ачаалагдаагүй байна.')}</p><button class="news-button" data-media-action="reload" type="button">Дахин унших</button></div>`;
                updateNewsSaveLabel();
                return;
            }
            const listing=adminMedia.broadcasts.slice().sort((a,b)=>b.startsAt-a.startsAt).map(item=>`<li><span>${item.round}-р тойрог · ${esc(item.title)} · ${item.published?'Нийтэлсэн':'Нуусан'}</span>
                <button class="news-button" data-media-action="broadcast" data-media-id="${esc(item.id)}" type="button">Засах<span class="sr-only"> · ${esc(item.title)}</span></button></li>`).join('');
            root.innerHTML=`<section class="news-box"><h3>LIVE удирдлага</h3><div class="news-actions">
                <button type="button" class="news-button" data-media-action="channel">YouTube суваг тохируулах</button>
                <button type="button" class="news-button" data-media-action="broadcast">+ Дамжуулалт нэмэх</button></div>
                ${mediaAdminError?`<p role="alert">${esc(mediaAdminError)}</p><button class="news-button" data-media-action="reload" type="button">Серверийн хувилбар унших</button>`:''}
                <div id="mediaEditor"></div>
                <h4>Дамжуулалт, бичлэг</h4><ul class="media-match-list">${listing}</ul></section>`;
            renderMediaEditor();
            updateNewsSaveLabel();
        }

        function renderMediaEditor() {
            const holder=document.getElementById('mediaEditor'), draft=mediaEditor;
            if(!holder||!draft)return;
            const field=(name,label,type='text',required=true,max=500)=>
                `<label>${label} <input class="news-field" name="${name}" type="${type}" value="${esc(draft[name])}" maxlength="${max}" ${required?'required':''}></label>`;
            const option=(value,label,selected)=>`<option value="${esc(value)}" ${value===selected?'selected':''}>${esc(label)}</option>`;
            let fields;
            if(draft.kind==='channel')fields=field('channelUrl','YouTube сувгийн холбоос','url',false,200);
            else {
                const round=`<label>Тойрог <select class="news-field" name="round" required>${appState.rounds.map(item=>option(item.round,item.title||item.round+'-р тойрог',draft.round)).join('')}</select></label>`;
                const matches=matchesInMediaRound(draft.round);
                const detail=field('date','Огноо (Улаанбаатар)','date')+field('time','Эхлэх цаг','time')+
                    `<label>Төлөв <select class="news-field" name="status">${Object.entries(broadcastLabels).map(([key,label])=>option(key,label,draft.status)).join('')}</select></label>
                    <fieldset><legend>Тоглолтын эхлэх цаг (секунд)</legend>${matches.map(match=>`<label>${esc(mediaMatchName(match))}
                    <input class="news-field" data-match-time="${esc(match.id)}" type="number" min="0" max="604800" step="1" value="${esc(draft.timestamps[match.id]??'')}"></label>`).join('')}</fieldset>`;
                fields=field('title','Гарчиг','text',true,120)+field('videoUrl','YouTube бичлэгийн холбоос','url')+round+detail+
                    `<label class="media-check"><input type="checkbox" name="published" ${draft.published?'checked':''}> Нийтлэх</label>`;
            }
            holder.innerHTML=`<form id="mediaAdminForm" class="media-editor"><fieldset ${mediaSaving?'disabled':''}>
                <legend>${draft.kind==='channel'?'YouTube суваг':'Дамжуулалтын тохиргоо'}</legend>
                <div class="media-fields">${fields}</div><div class="news-actions"><button class="news-button admin-save-primary" type="submit">Хадгалах</button>
                <button class="news-button" data-media-action="cancel" type="button">Болих</button></div></fieldset></form>`;
        }

        function editMediaField(event) {
            const el=event.target;
            const draft=mediaEditor;
            if(!draft||!el.closest('#mediaAdminForm')||mediaSaving)return;
            if(el.dataset.matchTime){
                const id=el.dataset.matchTime;
                if(el.value==='')delete draft.timestamps[id];
                else draft.timestamps[id]=el.valueAsNumber;
            }else if(el.name==='round'){
                if(event.type!=='change')return;
                draft.round=Number(el.value);
                draft.timestamps={};
                draft.date=appState.rounds.find(item=>item.round===draft.round)?.dateISO||'';
                renderMediaEditor();
                document.querySelector('#mediaAdminForm [name="round"]')?.focus();
            }else if(el.name){
                draft[el.name]=el.type==='checkbox'?el.checked:el.value;
            }
            mediaDirty=true;
            updateNewsSaveLabel();
        }

        async function saveMedia(event) {
            event.preventDefault();
            if(mediaSaving||!adminMedia||!mediaEditor||currentUser?.role!=='superadmin')return;
            const draft=mediaEditor;
            const fields={kind:draft.kind,baseRevision:adminMedia.revision};
            if(draft.kind==='channel'){
                if(youtubeChannel(draft.channelUrl)===null){showToast('YouTube сувгийн холбоос буруу байна.','warning');return;}
                fields.channelUrl=draft.channelUrl;
            } else {
                if(!youtubeVideo(draft.videoUrl)){showToast('YouTube бичлэгийн холбоос буруу байна.','warning');return;}
                fields.item={id:draft.id,title:draft.title,round:draft.round,videoUrl:draft.videoUrl,published:draft.published,
                    status:draft.status,startsAt:Date.parse(draft.date+'T'+draft.time+':00+08:00'),timestamps:draft.timestamps};
            }
            const signature=JSON.stringify(fields);
            if(mediaSaveAttempt?.signature!==signature)mediaSaveAttempt={signature,id:'mediasave_'+crypto.randomUUID()};
            fields.saveId=mediaSaveAttempt.id;
            mediaSaving=true;
            mediaAdminError='';
            renderMediaAdmin();
            try{
                const result=requireOk(await apiRequest('mediaSave',fields));
                adminMedia=result.media;
                mediaEditor=null; mediaDirty=false; mediaSaveAttempt=null;
                showToast('LIVE тохиргоог хадгаллаа.','success');
                publicMediaFetched=0;
                if(activeMainTab==='media')refreshPublicMedia(true);
            }catch(error){
                mediaAdminError=error.message;
                showToast(error.message,'warning');
            }finally{
                mediaSaving=false;
                renderMediaAdmin();
            }
        }

        const mediaAdminRoot=document.getElementById('mediaAdminContent');
        mediaAdminRoot?.addEventListener('input',editMediaField);
        mediaAdminRoot?.addEventListener('change',editMediaField);
        mediaAdminRoot?.addEventListener('submit',saveMedia);
        mediaAdminRoot?.addEventListener('click',event=>{
            const button=event.target.closest('[data-media-action]');
            if(!button||mediaSaving)return;
            const action=button.dataset.mediaAction;
            if(action==='reload')discardMediaDraft(()=>loadMediaAdmin({discard:true}));
            else if(action==='cancel')discardMediaDraft(()=>{
                mediaEditor=null;mediaDirty=false;mediaSaveAttempt=null;renderMediaAdmin();
            });
            else openMediaEditor(action,button.dataset.mediaId);
        });
        document.getElementById('mediaTabs')?.addEventListener('click',event=>{
            const button=event.target.closest('[data-media-tab]');
            if(button)setMediaTab(button.dataset.mediaTab);
        });

        let timerBusy = false, timerRequest = null, pendingMatchClock = null, cardForm = null;
        let pendingTimerCommand = '';
        const timerPendingLabels = {
            halfTime: 'Завсарлагыг баталгаажуулж байна…',
            secondHalf: 'Хоёрдугаар хагасыг баталгаажуулж байна…',
            finish: 'Тоглолт дууссаныг баталгаажуулж байна…'
        };
        let timerSound, timerTone;
        const timerAudioPref = 'fc_suu_timer_sound_v1';
        const timerAlerts = new Set();
        let timerSoundEnabled = true;
        try { timerSoundEnabled = localStorage.getItem(timerAudioPref) !== 'off'; } catch (_) {}
        let exportOpen = false, exportRound = '', exportCompact = false;
        const exportGroups = new Set(Object.keys(SuuV51.labels));
        const scoreWindow = 12 * 60 * 60 * 1000;
        const serverNow = () => timeAnchor ? Math.floor(timeAnchor.value + performance.now() - timeAnchor.local) : Date.now();
        const matchLocked = m => currentUser?.role === 'scoreadmin' &&
            (m.backfill || ((m.finishedAt != null || m.status === 'finished') &&
            (!Number.isSafeInteger(m.finishedAt) || serverNow() >= m.finishedAt + scoreWindow)));

        const scoreText = score => score ? score.join('–') : '—';

        function matchTeams(home, away, center) {
            const team = (side, item) => `<span class="match-fixture-team match-fixture-${side}">
                <span aria-hidden="true" class="match-team-symbol">${esc(item.emoji)}</span>
                <span class="team-name">${esc(item.name)}</span></span>`;
            return `<span class="match-fixture">${team('home', home)}<span class="match-fixture-center">${center}</span>${team('away', away)}</span>`;
        }

        function matchDetailsV51(match, { showTeams = true } = {}) {
            const state=isAdminPage && adminDraft ? adminDraft : appState;
            const report=SuuV51.matchReport(state,match);
            const [home,away]=[report.homeTeam,report.awayTeam];
            const statuses={upcoming:'Товлогдсон',live:'LIVE',finished:'FT · Дууссан',postponed:'Хойшилсон'};
            const clock=match.clock;
            const date=state.rounds.find(round=>round.round===match.round);
            const meta = [date?.title || match.round+'-р тойрог', date?.dateLabel || report.date || 'Огноо бүртгэлгүй'];
            if (showTeams || ['live', 'finished'].includes(match.status)) meta.push(match.time);
            if (showTeams || match.status === 'upcoming') meta.push(statuses[match.status]);
            const identity=`<section aria-label="Тоглолтын мэдээлэл" class="match-report-header">
                ${showTeams ? matchTeams(home, away, `<strong class="match-header-score">${scoreText(report.score)}</strong>`) : ''}
                <p class="match-report-meta">${meta.map(item => `<span>${esc(item)}</span>`).join('')}</p>
                ${clock && clock.phase!=='notStarted'?matchClockSummary(match,report):''}</section>`;
            const played=match.status==='live'||match.status==='finished';
            let sections=identity;
            if(played)sections+=matchOverview(report)+goalTimeline(report)+matchCards(report);
            const adminLink=currentUser && !isAdminPage ?
                `<a class="news-button" href="${adminUrl(match.id)}">Админ хэсэг</a>` : '';
            return `<div class="match-report">${sections}${adminLink}</div>`;
        }

        function canTickPublicClock() {
            const source = document.body.dataset.publicSource;
            return !document.hidden && navigator.onLine && (source === 'firebase' ||
                (source === 'sheets' && !publicClockNeedsRead));
        }

        function tickPublicMatchClocks() {
            if (!canTickPublicClock()) return;
            publicClockTime = serverNow();
            for (const item of document.querySelectorAll('[data-public-match-clock]')) {
                const clock = appState.matches.find(match => match.id === item.dataset.publicMatchClock)?.clock;
                if (!clock) continue;
                const phase = item.closest('.match-report-note').querySelector('.match-clock-phase');
                const effective = effectiveMatchClock(clock,publicClockTime);
                phase.textContent = effective.phase === 'interval' ? 'Завсарлага (HT)' : matchClockPhases[clock.phase];
                item.parentElement.hidden = effective.phase === 'interval';
                item.textContent = SuuV51.clockText(SuuV51.remaining(clock,publicClockTime));
            }
        }

        const matchClockPhases = {first:'I хагас',interval:'Завсарлага (HT)',second:'II хагас',finished:'Таймер дууссан'};
        function matchClockSummary(match,report) {
            const clock=match.clock;
            const parts=['хагас '+SuuV51.clockText(clock.halfSeconds)];
            const publicTick = !isAdminPage && match.status === 'live' &&
                clock.runningSince != null && ['first', 'second'].includes(clock.phase);
            if(!publicTick && ['first','second'].includes(clock.phase))parts.push(
                (clock.runningSince==null?'түр зогссон':'татсан үеийн үлдсэн цаг')+' '+SuuV51.clockText(SuuV51.remaining(clock,serverNow())));
            if(report.playedSeconds!=null)parts.push('тоглосон '+SuuV51.clockText(report.playedSeconds));
            let ticker = '', phase = clock.phase;
            if (publicTick) {
                if (canTickPublicClock()) publicClockTime = serverNow();
                const now = publicClockTime ?? (appState.updatedAt || clock.runningSince);
                phase = effectiveMatchClock(clock,now).phase;
                ticker = '<span' + (phase === 'interval' ? ' hidden' : '') + '> · Үлдсэн цаг <span data-public-match-clock="' +
                    esc(match.id) + '">' + SuuV51.clockText(SuuV51.remaining(clock,now)) + '</span></span>';
            }
            return '<p class="match-report-note"><span class="match-clock-phase">' + matchClockPhases[phase] +
                '</span> · ' + esc(parts.join(' · ')) + ticker + '</p>';
        }

        function matchOverview(report) {
            if (!report.score) return '';
            const [home,away] = report.score;
            return '<section><h4>Гоол</h4><p class="match-report-meta">' +
                '<span>' + esc(report.homeTeam.name) + ' ' + home + '</span>' +
                '<span>' + esc(report.awayTeam.name) + ' ' + away + '</span></p></section>';
        }

        function goalTimeline(report) {
            if(report.backfilled)return `<section><h4>Бүртгэгдсэн хувийн дүн</h4><p class="match-report-note">Гоолын дараалал тодорхойгүй.</p>${report.players.filter(p=>p.goals||p.assists).map(p=>`<p>${esc(p.player.name)} · ${p.goals} гоол, ${p.assists} ассист</p>`).join('')}</section>`;
            const goals=report.goals.map(goal=>{
                const side=goal.team?.id===report.homeTeam.id?'home':goal.team?.id===report.awayTeam.id?'away':'unknown';
                const suffix = goal.isOwnGoal ? 'OG' : {penalty:'PK', freekick:'FK'}[goal.goalType];
                const assister = goal.assist.status === 'recorded' ? goal.assist.player.name : '';
                const name = esc(goal.player.name) + (suffix ? ' (' + suffix + ')' : '');
                const content = '<strong class="match-goal-scorer"><span aria-hidden="true">⚽</span><span>' + name + '</span></strong>' +
                    (assister ? '<small class="match-goal-assist">Ассист: ' + esc(assister) + '</small>' : '') +
                    (goal.minute == null ? '' : '<small>' + goal.minute + '′</small>');
                const item=`<div class="match-goal match-goal-${side}">${content}</div>`;
                return `<li>${item}<strong class="match-goal-score">${scoreText(goal.score)}</strong></li>`;
            }).join('');
            const note=report.scoreMatchesEvents===false ?
                '<p class="v51-warning">Оноо, гоолын бүртгэл зөрсөн тул хуримтлагдсан оноо тодорхойгүй.</p>' : '';
            const missing = [];
            if (report.goals.some(goal => goal.minute == null)) missing.push('минут');
            if (report.goals.some(goal => goal.assist.status === 'missing')) missing.push('ассист');
            if (report.goals.some(goal => goal.goalType === 'unknown')) missing.push('гоолын төрөл');
            return `<section><h4>Гоолын дараалал</h4>
                ${note}${goals?`<ol class="match-goal-timeline">${goals}</ol>`:'<p class="match-report-note">Гоолын үйл явдал бүртгэгдээгүй.</p>'}
                ${missing.length ? `<p class="match-report-note">Зарим гоолын ${missing.join(', ')} бүртгэлгүй.</p>` : ''}</section>`;
        }

        function matchCards(report) {
            if (!report.cards.length) return '';
            const cards = report.cards.map(card => '<li>' + (card.type === 'yellow' ? '🟨' : '🟥') +
                ' ' + esc(card.player.name) + (card.minute == null ? '' : ' ' + card.minute + '′') + '</li>').join('');
            return '<section><h4>Бүртгэгдсэн карт</h4><ul class="match-people">' + cards + '</ul></section>';
        }

        const hasStartedMatchClock = match => Boolean(match.clock && match.clock.phase !== 'notStarted');
        const timerCanReset = match => serverTimerResetVersion === 1 && match.status === 'live' &&
            ['first','interval','second'].includes(match.clock?.phase) && match.finishedAt == null &&
            match.homeScore === 0 && match.awayScore === 0 && !match.goals.length && !match.cards.length;

        function effectiveMatchClock(clock, now) {
            if (!serverMatchQuickUpdate || clock?.phase !== 'first' || clock.runningSince == null ||
                SuuV51.remaining(clock, now) > 0) return clock;
            return {...clock,phase:'interval',runningSince:null,elapsedMs:clock.halfSeconds*1000,firstHalfEnd:clock.halfSeconds};
        }

        function displayedMatchClock(match) {
            const pending = pendingMatchClock?.matchId === match.id ? pendingMatchClock : null;
            const now = pending ? pending.serverAtClick + performance.now() - pending.localAtClick : serverNow();
            return {clock:pending?.clock ?? effectiveMatchClock(match.clock, now),now};
        }

        const restartBlockedMessage = 'Гоол эсвэл карт бүртгэсэн үеийг дахин эхлүүлэх боломжгүй.';
        function currentPeriodHasEvents(match, phase) {
            const half = phase === 'first' ? 1 : 2;
            const matches = [match, appState.matches.find(item=>item.id===match.id)];
            return matches.some(item=>item && [...item.goals,...item.cards].some(event=>event.half == null || event.half === half));
        }

        function projectMatchClock(match, command, halfSeconds) {
            if (!['start','pause','resume'].includes(command)) return null;
            const serverAtClick = serverNow(), localAtClick = performance.now();
            let clock;
            if (command === 'start') {
                clock = {phase:'first',halfSeconds,elapsedMs:0,runningSince:serverAtClick};
            } else {
                clock = {...match.clock};
                if (command === 'pause') {
                    clock.elapsedMs = Math.min(clock.halfSeconds * 1000,
                        clock.elapsedMs + Math.max(0, serverAtClick - clock.runningSince));
                    clock.runningSince = null;
                } else clock.runningSince = serverAtClick;
            }
            return {matchId:match.id,clock,serverAtClick,localAtClick};
        }

        function timerPanel(match) {
            if (serverClockVersion !== 1) return '';
            const {clock,now} = displayedMatchClock(match);
            const button = (command, label, icon = '', reason = '') =>
                '<button type="button" class="news-button" onclick="changeMatchTimer(\'' + command + '\')" ' +
                (timerBusy || reason ? 'disabled ' : '') +
                (icon ? 'aria-label="' + label + '" title="' + (reason || label) + '"' : '') +
                '>' + (icon ? '<span aria-hidden="true">' + icon + '</span>' : label) + '</button>';
            const notStarted = !clock || clock.phase === 'notStarted';
            const halfSeconds = clock?.halfSeconds ?? 480;
            const canStart = notStarted && ['upcoming','live'].includes(match.status);
            let controls = '', transport = '', restartNotice = '';
            if (canStart) controls = button('start','1-р үе эхлүүлэх');
            else if (clock?.phase === 'interval') controls = button('secondHalf','2-р үе эхлүүлэх');
            else if (clock?.phase === 'finished') controls = button('reopen','Тоглолтыг дахин нээх');
            else if (!notStarted) {
                const running = clock.runningSince != null;
                restartNotice = currentPeriodHasEvents(match,clock.phase) ? restartBlockedMessage : '';
                transport = '<span id="v51TimerRunning">' + (running ? button('pause','Түр зогсоох','Ⅱ') :
                    button('resume','Үргэлжлүүлэх','▶')) + '</span>' + button('restart','Дахин эхлүүлэх','↻',restartNotice);
                controls = clock.phase === 'first' ? button('halfTime','1-р үе дуусгах') : button('finish','Тоглолт дуусгах');
            }
            if (timerCanReset(match)) controls += button('reset','Шинээр эхлэх');
            const phase = {first:'Нэгдүгээр хагас',interval:'Завсарлага (HT)',second:'Хоёрдугаар хагас',finished:'Дууссан (FT)'};
            const seconds = notStarted ? halfSeconds : ['interval','finished'].includes(clock.phase) ? 0 : SuuV51.remaining(clock,now);
            const duration = SuuV51.clockText(seconds).split(':');
            const input = (part, label, min, max, value, disabled) => '<input id="v51Half' + part +
                '" type="number" step="1" min="' + min + '" max="' + max + '" value="' + value +
                '" aria-label="' + label + '" ' + (disabled ? 'disabled' : '') + '>';
            const face = canStart ? '<div class="v51-clock-inputs">' +
                input('Minutes','Үеийн минут',serverMatchQuickUpdate ? 0 : 1,60,duration[0],timerBusy) + ':' +
                input('Seconds','Үеийн секунд',0,59,duration[1],timerBusy || !serverMatchQuickUpdate) + '</div>' :
                '<strong id="v51ClockDisplay">' + SuuV51.clockText(seconds) + '</strong>';
            const label = timerSoundEnabled ? 'Таймерийн дууг унтраах' : 'Таймерийн дууг асаах';
            return '<div class="v51-clock" data-phase="' + (clock?.phase || 'notStarted') +
                '" aria-busy="' + timerBusy + '"><div class="v51-clock-row">' + face +
                '<div class="v51-clock-transport">' + transport + '</div></div>' +
                '<span>' + (notStarted ? 'Эхлээгүй (NS)' : phase[clock.phase]) + '</span>' +
                (restartNotice ? '<small>' + restartNotice + '</small>' : '') +
                (canStart && !serverMatchQuickUpdate ? '<small>Энэ сервер бүхэл минут дэмжинэ.</small>' : '') +
                '<p id="v51ClockNotice" role="status">' + (timerBusy ? timerPendingLabels[pendingTimerCommand] || 'Таймерийг синхрончилж байна…' : '') + '</p>' +
                '<div class="news-actions">' + controls + '<button type="button" class="news-button" onclick="toggleTimerSound()" aria-label="' + label +
                '" aria-pressed="' + timerSoundEnabled + '">' + (timerSoundEnabled ? '🔊' : '🔇') + '</button></div></div>';
        }

        function unlockTimerSound() {
            if (!timerSoundEnabled || !window.AudioContext) return;
            try {
                timerSound ||= new AudioContext();
                if (timerSound.state !== 'running') return timerSound.resume().catch(()=>{});
            } catch (_) {}
        }

        function toggleTimerSound() {
            timerSoundEnabled = !timerSoundEnabled;
            try { localStorage.setItem(timerAudioPref,timerSoundEnabled ? 'on' : 'off'); } catch (_) {}
            if (timerSoundEnabled) unlockTimerSound();
            else if (timerTone) timerTone.stop();
            renderAdminMatchEditor();
        }

        function makeRefereeWhistle(context, phase) {
            const notes=phase==='second' ? [[0,0.19],[0.34,0.19],[0.68,0.62]] : [[0,0.22],[0.4,0.29]];
            const last=notes[notes.length-1];
            const buffer=context.createBuffer(1,Math.ceil((last[0]+last[1])*context.sampleRate),context.sampleRate);
            const samples=buffer.getChannelData(0), tau=2*Math.PI;
            for (const [start,duration] of notes) {
                const offset=Math.round(start*context.sampleRate);
                const length=Math.min(Math.floor(duration*context.sampleRate),samples.length-offset);
                for (let i=0;i<length;i++) {
                    const t=i/context.sampleRate;
                    const attack=Math.min(1,t/0.026,(duration-t)/0.045);
                    const flutter=0.83+0.17*Math.sin(tau*36*t);
                    const pitch=tau*2670*t+1.4*Math.sin(tau*28*t);
                    samples[offset+i]=0.24*attack*flutter*(0.68*Math.sin(pitch)+0.22*Math.sin(tau*2320*t)+0.1*Math.sin(2*pitch));
                }
            }
            return buffer;
        }

        function playRefereeWhistle(phase) {
            if (!timerSoundEnabled || timerSound?.state!=='running') return;
            if(timerTone)timerTone.stop();
            const tone=timerSound.createBufferSource();
            tone.buffer=makeRefereeWhistle(timerSound,phase);
            tone.connect(timerSound.destination);
            timerTone=tone;
            tone.onended=()=>{
                tone.disconnect();
                if(timerTone===tone)timerTone=null;
            };
            tone.start();
        }

        function signalMatchHalfEnd(match, clock) {
            const key = 'fc_suu_timer_end_v1:' + match.id + ':' + clock.phase;
            const run = String(clock.startedAt ?? 0);
            const alert = key + ':' + run;
            if (timerAlerts.has(alert)) return;
            timerAlerts.add(alert);
            try {
                if (localStorage.getItem(key) === run) return;
                localStorage.setItem(key,run);
            } catch (_) {}
            playRefereeWhistle(clock.phase);
        }

        function tickMatchClock() {
            const m = getDraftMatch();
            if (!m || !document.getElementById('adminModal').classList.contains('flex')) return;
            const deadline = document.getElementById('v51ScoreDeadline');
            if (deadline && matchLocked(m) && deadline.dataset.locked !== 'true') { renderAdminMatchEditor(); return; }
            if (deadline && !matchLocked(m) && Number.isSafeInteger(m.finishedAt)) {
                const seconds = Math.max(0, Math.ceil((m.finishedAt + scoreWindow - serverNow()) / 1000));
                deadline.textContent = 'Засах хугацаа үлдсэн · ' + Math.floor(seconds/3600) + ':' + SuuV51.clockText(seconds%3600);
            }
            const display = document.getElementById('v51ClockDisplay');
            const {clock,now} = displayedMatchClock(m);
            const panel = display?.closest('.v51-clock');
            if (panel && clock && panel.dataset.phase !== clock.phase && !timerBusy) {
                if (panel.dataset.phase === 'first' && clock.phase === 'interval') signalMatchHalfEnd(m,m.clock);
                panel.outerHTML = timerPanel(m);
                return;
            }
            if (!display || !clock || !['first','second'].includes(clock.phase)) return;
            const left = SuuV51.remaining(clock,now);
            display.textContent = SuuV51.clockText(left);
            if (!timerBusy) document.getElementById('v51ClockNotice').textContent =
                left === 0 ? 'Цаг дууслаа. Үе эсвэл тоглолтыг дуусгана уу.' : '';
            const running = document.getElementById('v51TimerRunning');
            if (running) running.querySelector('button').disabled = timerBusy || left === 0;
            if (left === 0 && !timerBusy) signalMatchHalfEnd(m,clock);
        }

        async function changeMatchTimer(command, confirmed=false) {
            let match = getDraftMatch();
            if (!match || matchLocked(match) || timerBusy || serverClockVersion !== 1) return;
            if (command === 'reset' && !timerCanReset(match)) return;
            if (command === 'restart') {
                const {clock} = displayedMatchClock(match);
                if (!['first','second'].includes(clock?.phase)) return;
                if (currentPeriodHasEvents(match,clock.phase)) {
                    showToast(restartBlockedMessage,'warning');
                    return;
                }
            }
            if (['restart','reopen','reset'].includes(command) && !confirmed) {
                const prompts = {
                    restart:['Таймерийг дахин эхлүүлэх үү?','Тухайн үеийн цаг эхнээсээ явна. Оноо, өмнөх үеийн бүртгэл хадгалагдана.','Дахин эхлүүлэх'],
                    reopen:['Тоглолтыг дахин нээх үү?','Үр дүн LIVE болно. Анхны FT цаг болон засварын хугацаа хэвээр байна.','Дахин нээх'],
                    reset:['Тоглолтыг шинээр эхлүүлэх үү?','Цаг, хагас, төлөвийг NS-д буцаана. Тохируулсан хугацаа хэвээр үлдэнэ.','Шинээр эхлэх']
                };
                askConfirmation(...prompts[command], () => {
                    if (getDraftMatch()?.id === match.id) changeMatchTimer(command,true);
                });
                return;
            }
            if (goalForm || cardForm) { showToast('Үйл явдлын маягтыг эхлээд дуусгана уу.','warning'); return; }
            const duration = document.getElementById('v51HalfMinutes');
            const seconds = document.getElementById('v51HalfSeconds');
            const halfMinutes = duration?.valueAsNumber;
            const extraSeconds = seconds?.valueAsNumber;
            const halfSeconds = halfMinutes * 60 + extraSeconds;
            if (command === 'start' && (!duration?.checkValidity() || !seconds?.checkValidity() ||
                !Number.isInteger(halfSeconds) || halfSeconds < (serverMatchQuickUpdate ? 1 : 60) || halfSeconds > 3600)) {
                showToast('Үеийн хугацааг 60 минутаас хэтрүүлэхгүй оруулна уу.','warning'); return;
            }
            if (['pause','resume'].includes(command)) {
                const clock = match.clock;
                if (!clock || !['first','second'].includes(clock.phase) || SuuV51.remaining(clock,serverNow())<=0 ||
                    (command==='pause' ? clock.runningSince==null : clock.runningSince!=null)) return;
            }
            unlockTimerSound();
            timerBusy = true;
            pendingTimerCommand = command;
            syncEpoch++;
            pendingMatchClock = projectMatchClock(match,command,halfSeconds);
            renderAdminMatchEditor();

            const workspace = document.getElementById('adminWorkspace');
            const tabs = document.getElementById('adminSubTabs');
            let awaitingWrite = false;
            try {
                if (hasUnsavedChanges) await handleMasterSave(true);
                if (hasUnsavedChanges || getDraftMatch()?.id !== match.id) return;
                workspace.inert = true;
                tabs.inert = true;
                match = getDraftMatch();
                const signature = [match.id,match.clock?.version??0,command,command === 'start' ? halfSeconds : '',draftBaseRevision].join(':');
                if (timerRequest?.signature !== signature) timerRequest = {signature,id:'timer_' + crypto.randomUUID()};
                awaitingWrite = true;
                const result = await apiRequest('matchTimer',{matchId:match.id,command,...(command === 'start' ? (serverMatchQuickUpdate ? {halfSeconds} : {halfMinutes}) : {}),requestId:timerRequest.id,
                    clockVersion:match.clock?.version??0,baseRevision:draftBaseRevision});
                awaitingWrite = false;
                timerRequest = null;
                pendingMatchClock = null;
                if (result.data && applyServerState(result.data)) resetDraftFromServer(match.id);
                requireOk(result);
                if (result.warning) showToast(result.warning,'warning');
            } catch (error) {
                pendingMatchClock = null;
                renderAdminMatchEditor();
                showToast(error.message,'warning');
                if (awaitingWrite) {
                    // A response can be lost after the server writes. Keep the request ID for a safe retry.
                    try {
                        const newest = requireOk(await apiRequest());
                        if (applyServerState(newest.data)) resetDraftFromServer(match.id);
                    } catch (_) {}
                }
            } finally {
                pendingMatchClock = null;
                pendingTimerCommand = '';
                timerBusy = false;
                workspace.inert = false;
                tabs.inert = false;
                renderAdminMatchEditor();
                const duration = document.getElementById('v51HalfMinutes');
                if (command==='start' && duration && getDraftMatch()?.id===match.id) {
                    duration.value=String(halfMinutes).padStart(2,'0');
                    document.getElementById('v51HalfSeconds').value=String(extraSeconds).padStart(2,'0');
                }
            }
        }

        function captureEventTime(match) {
            if (canCorrectFinishedMatch(match)) return {};
            if (!hasStartedMatchClock(match)) return {};
            const now = serverNow();
            const clock = effectiveMatchClock(match.clock,now);
            if (!['first','second'].includes(clock.phase)) return {needsManual:true};
            const half = clock.phase === 'first' ? 1 : 2;
            const seconds = clock.halfSeconds - SuuV51.remaining(clock,now);
            return {half,halfElapsedSeconds:seconds,needsConfirmation:seconds===clock.halfSeconds,confirmed:false};
        }
        function eventTimeFields(form, match, kind) {
            if (!hasStartedMatchClock(match)) return '<p class="news-muted">Таймер эхлээгүй. Үйл явдлын цагийг тодорхойгүйгээр хадгална.</p>';
            const half = form.half || '';
            return '<div class="v51-event-time">' +
                (canCorrectFinishedMatch(match) ? '<small>FT засвар · Үеийн үндсэн хугацаа ' + SuuV51.clockText(match.clock.halfSeconds) + '.</small>' : '') +
                '<label>Хагас <select class="news-field" onchange="setMatchEventTime(\'' + kind + '\',\'half\',this.value)">' +
                '<option value="">Цаггүй</option>' + [1,2].map(n=>'<option value="'+n+'" '+(half===n?'selected':'')+'>'+n+'-р хагас</option>').join('') +
                '</select></label><label>Хагасын өнгөрсөн цаг (MM:SS) <input class="news-field" aria-label="Хагасын өнгөрсөн цаг" value="' +
                esc(form.timeText ?? (form.halfElapsedSeconds == null ? '' : SuuV51.clockText(form.halfElapsedSeconds))) +
                '" placeholder="00:00" onchange="setMatchEventTime(\''+kind+'\',\'time\',this.value)"></label>' +
                (form.needsConfirmation ? '<label><input type="checkbox" '+(form.confirmed?'checked':'')+' onchange="setMatchEventTime(\''+kind+'\',\'confirmed\',this.checked)"> Сүүлийн мөчийн цагийг баталгаажуулж байна</label>' : '') +
                (form.needsManual ? '<small>Хагас болон бодит цагийг сонгоно уу.</small>' : '') + '</div>';
        }
        function setMatchEventTime(kind, field, value) {
            const form = kind==='goal' ? goalForm : cardForm;
            if (!form) return;
            if (field==='confirmed') form.confirmed=value;
            if (kind==='card' && field==='playerId') form.playerId=value;
            if (kind==='card' && field==='type') form.type=value;
            if (field==='half') form.half=Number(value)||null;
            if (field==='time') {
                form.timeText=value;
                const parts=value.match(/^(\d{1,2}):([0-5]\d)$/);
                form.halfElapsedSeconds=parts ? Number(parts[1])*60+Number(parts[2]) : null;
            }
        }
        function eventTimePayload(form, match) {
            if (!hasStartedMatchClock(match)) return {};
            if (!form.half && !form.timeText && form.halfElapsedSeconds==null && !form.needsManual) return {};
            const end=form.half===1 ? match.clock.firstHalfEnd : match.clock.secondHalfEnd;
            const correction=canCorrectFinishedMatch(match);
            const limit=correction ? match.clock.halfSeconds : (end ?? match.clock.halfSeconds);
            if (![1,2].includes(form.half)||!Number.isInteger(form.halfElapsedSeconds)||form.halfElapsedSeconds<0||form.halfElapsedSeconds>limit ||
                (!correction && form.half===2 && !['second','finished'].includes(match.clock.phase))) {
                showToast('Хагас болон тоглолтын цагийг шалгана уу.','warning');return null;
            }
            if(form.needsConfirmation && !form.confirmed && form.halfElapsedSeconds===match.clock.halfSeconds) {
                showToast('Сүүлийн мөчийн цагийг баталгаажуулна уу.','warning');return null;
            }
            return {half:form.half,halfElapsedSeconds:form.halfElapsedSeconds,
                elapsedSeconds:(form.half-1)*match.clock.halfSeconds+form.halfElapsedSeconds};
        }
        function showMatchCardForm() {
            const match=getDraftMatch();
            if(!match || matchLocked(match))return;
            const playerId=document.getElementById('cardBuilderPlayerSelect')?.value;
            const type=document.getElementById('cardBuilderTypeSelect')?.value;
            if(!playerId)return;
            cardForm={matchId:match.id,playerId,type,...captureEventTime(match)};
            renderAdminMatchEditor();
        }
        function closeMatchCardForm() { cardForm=null;renderAdminMatchEditor(); }
        function editMatchCard(index) {
            const match=getDraftMatch(), card=match?.cards[index];
            if(!card || matchLocked(match))return;
            cardForm={matchId:match.id,...card};
            renderAdminMatchEditor();
        }

        function aiExportMarkup() {
            return '<div class="news-actions mb-2"><button type="button" class="news-button news-primary" onclick="copyAiExport()">AI өгөгдөл хуулах</button></div>' +
                '<details class="news-box" id="v51AiExport" '+(exportOpen?'open':'')+' ontoggle="toggleAiExport(this.open)">' +
                '<summary>AI-д өгөх өгөгдөл</summary><div class="news-actions"><label>Тойрог <select id="v51AiRound" class="news-field" onchange="changeAiExport()">' +
                appState.rounds.map(r=>{
                    const matches=appState.matches.filter(m=>m.round===r.round);
                    const checked=matches.length&&matches.every(m=>m.status==='finished');
                    return '<option value="'+r.round+'" '+(String(r.round)===exportRound?'selected':'')+'>'+(checked?'✓ ':'')+esc(r.title)+'</option>';
                }).join('') +
                '</select></label><label>Горим <select id="v51AiMode" class="news-field" onchange="changeAiExport()"><option value="full">Дэлгэрэнгүй</option><option value="short" '+(exportCompact?'selected':'')+'>Товч</option></select></label></div>' +
                '<fieldset class="news-actions"><legend>Мэдээллийн бүлгүүд</legend>' + Object.entries(SuuV51.labels).map(([k,v])=>
                    '<label><input type="checkbox" data-ai-section="'+k+'" onchange="changeAiExport()" '+(exportGroups.has(k)?'checked':'')+'> '+esc(v)+'</label>').join('') +
                '</fieldset><label>Markdown урьдчилсан харагдац<textarea id="v51AiText" class="news-field" rows="10" readonly></textarea></label>' +
                '<div class="news-actions">' +
                '<button type="button" class="news-button" onclick="downloadAiExport(\'txt\')">TXT татах</button>' +
                '<button type="button" class="news-button" onclick="downloadAiExport(\'md\')">Markdown татах</button>' +
                '<a class="news-button" href="https://chatgpt.com/" target="_blank" rel="noopener noreferrer">ChatGPT нээх</a></div></details>';
        }
        function toggleAiExport(open) { exportOpen=open;if(open)changeAiExport(); }
        function changeAiExport() {
            if(currentUser?.role!=='superadmin')return;
            const round=document.getElementById('v51AiRound');
            const target=document.getElementById('v51AiText');
            if(!round||!target)return;
            exportRound=round.value;
            exportCompact=document.getElementById('v51AiMode').value==='short';
            exportGroups.clear();
            document.querySelectorAll('[data-ai-section]:checked').forEach(el=>exportGroups.add(el.dataset.aiSection));
            if(!synced){target.value='Баталгаажсан өгөгдөл ачаалагдаагүй байна.';return;}
            const report=SuuV51.report(appState,{round:exportRound,today:todayISO()});
            target.value=report.ok ? SuuV51.markdown(report,[...exportGroups],exportCompact) : 'Тойрог олдсонгүй.';
        }
        async function copyAiExport() {
            if(currentUser?.role!=='superadmin'||!synced)return;
            changeAiExport();
            const field=document.getElementById('v51AiText');
            if(!field?.value)return;
            try { await navigator.clipboard.writeText(field.value);showToast('Мэдээллийг хууллаа.','success'); }
            catch (_) {
                document.getElementById('v51AiExport').open=true;
                field.focus();field.select();
                showToast('Сонгосон текстийг төхөөрөмжийн хуулах үйлдлээр хуулна уу.','warning');
            }
        }
        function downloadAiExport(ext) {
            const text=document.getElementById('v51AiText')?.value;
            if(currentUser?.role!=='superadmin'||!synced||!text||!['txt','md'].includes(ext))return;
            const link=document.createElement('a');
            const url=URL.createObjectURL(new Blob([text],{type:(ext==='md'?'text/markdown':'text/plain')+';charset=utf-8'}));
            link.href=url;link.download='suu-fc-'+SuuV51.season+'-round-'+exportRound+'.'+ext;
            document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
        }

        // Expose Global Handlers
        Object.assign(window, {
            openBackfillMatch, updateBackfillMatch,
            toggleScheduleResult,
            toggleHomeRound, toggleAdminRound, changeMatchTimer, toggleTimerSound, setMatchEventTime, showMatchCardForm, editMatchCard, closeMatchCardForm,
            toggleAiExport, changeAiExport, copyAiExport, downloadAiExport,
            switchMainTab, loadGuidelines,
            refreshPublicNews, openNewsArticle, copyNewsLink, copySavedNewsShare, loadNewsAdmin, selectNewsDraft, backToNewsLibrary, deleteCurrentNews,
            setStatsView, setStatsFilter, renderStatistics, changeCalendarMonth, calendarToday, selectCalendarDate, openCalendarRound, extendSeasonTo12, editDraftTeamName,
            selectRoundFilter,
            filterScheduleByTeam,
            clearTeamScheduleFilter,
            toggleMatchExpand,
            setTableMode,
            renderScorersTab, setScorerMode,
            renderPlayerDirectory, resetPlayerDirectory, openPlayerProfile, closePlayerProfile,
            openLoginModal,
            closeLoginModal,
            toggleLoginPassword,
            switchLoginModalView,
            updateRecoveryHintPreview,
            submitLogin,
            submitPasswordRecovery,
            logoutAdmin,
            openAdminModal,
            openAdminForMatch,
            requestCloseAdminModal,
            switchAdminSubTab,
            onAdminRoundFilterChange,
            renderAdminMatchEditor,
            setGoalBuilderTeam,
            setGoalBuilderOwnGoal, openGoalForm, setGoalBuilderPlayer, setGoalBuilderAssist, setGoalBuilderOrder,
            retrySheetsConnection,
            changeAdminMatch,
            editSequentialGoal,
            cancelGoalEdit,
            updateDraftMatchField,
            setAdminMatchStatus,
            appendSequentialGoal,
            moveSequentialGoal,
            deleteSequentialGoal,
            appendMatchCard,
            deleteMatchCard,
            updateDraftRoundDateISO,
            updateDraftRoundDate,
            updateDraftRoundBye,
            updateScheduleMatch,
            addDraftRound,
            deleteDraftRound,
            addDraftMatch,
            deleteDraftMatch,
            jumpToMatchScoring,
            updateDraftTeam,
            renderDraftPlayersList,
            loadDraftPlayerForEdit,
            resetDraftPlayerForm,
            applyDraftPlayerForm,
            removeDraftPlayer,
            restoreDraftPlayer,
            permanentlyDeleteDraftPlayer,
            updateDraftSetting,
            resetDraftSettingsToDefaults, resetDraftNavLabels,
            setMenuVisibility, enableAllPublicMenus, cancelMenuVisibility,
            updateDraftPrize,
            loadConflictArchive,
            restoreConflictArchiveItem,
            deleteConflictArchiveItem,
            confirmManualSeasonReset,
            handleMasterSave
        });

        // Prevent loss of unconfirmed admin changes on refresh or navigation.
        window.addEventListener("beforeunload", event => { if (hasUnsavedChanges || saving || goalEdit || goalForm || newsDirty || newsBusy || mediaDirty || mediaSaving) { event.preventDefault(); event.returnValue = ""; } });
        document.addEventListener("click", e => {
            const target = e.target.closest?.('[data-profile-id]');
            if (target) openPlayerProfile(target.dataset.profileId, target);
        });
        const playerDialog = document.getElementById("playerProfileDialog");
        playerDialog?.addEventListener("click", e => {
            if(e.target !== playerDialog) return;
            const r = playerDialog.getBoundingClientRect();
            if(e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) closePlayerProfile();
        });
        playerDialog?.addEventListener("close", () => {
            const id = profilePlayerId;
            profilePlayerId = null;
            if (profileOpener?.isConnected) profileOpener.focus({preventScroll:true});
            else if(id) Array.from(document.querySelectorAll('[data-profile-id]')).find(el=>el.dataset.profileId===id && el.getClientRects().length)?.focus({preventScroll:true});
            profileOpener = null;
        });
        document.addEventListener('click',e=>{
            const t=e.target.closest?.('[data-news-open],[data-news-edit],[data-news-remove],[data-news-cover]');if(!t)return;
            if(t.dataset.newsOpen){if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;e.preventDefault();openNewsArticle(t.dataset.newsOpen);}
            else if(t.dataset.newsEdit)selectNewsDraft(t.dataset.newsEdit);
            else if(t.dataset.newsRemove)updateNewsImage(t.dataset.newsRemove,false);
            else if(t.dataset.newsCover)updateNewsImage(t.dataset.newsCover,true);
        });
        document.getElementById('newsAdminContent')?.addEventListener('input',e=>{if(e.target.id==='newsLibrarySearch'){newsLibrarySearch=e.target.value;renderNewsLibraryRows();}else if(e.target.dataset.newsField)updateNewsField(e.target);});
        document.getElementById('newsAdminContent')?.addEventListener('change',e=>{if(e.target.id==='newsLibraryFilter'){newsLibraryFilter=e.target.value;renderNewsLibraryRows();}else if(e.target.dataset.newsField)updateNewsField(e.target);else if(e.target.id==='newsFileInput')addNewsPhotos(Array.from(e.target.files||[]));});
        // V4.7 mobile menus; desktop navigation remains visible.
        function setMobileMenu(which,open){
            const b=document.getElementById(which==='main'?'mainBurger':'adminBurger'),nav=document.getElementById(which==='main'?'leagueNav':'adminSubTabs');
            if(!b||!nav)return;nav.classList.toggle('mobile-open',!!open);b.setAttribute('aria-expanded',String(!!open));b.setAttribute('aria-label',(which==='main'?'Үндсэн':'Удирдлагын')+' цэс '+(open?'хаах':'нээх'));b.firstElementChild.textContent=open?'×':'☰';
        }
        ['main','admin'].forEach(which=>{const b=document.getElementById(which==='main'?'mainBurger':'adminBurger');b?.addEventListener('click',()=>setMobileMenu(which,b.getAttribute('aria-expanded')!=='true'));});
        document.addEventListener('click',e=>{if(!e.target.closest('#leagueNav,#mainBurger'))setMobileMenu('main',false);if(!e.target.closest('#adminSubTabs,#adminBurger'))setMobileMenu('admin',false);});
        document.addEventListener('keydown',e=>{if(e.key==='Escape'){const b=['adminBurger','mainBurger'].map(id=>document.getElementById(id)).find(x=>x?.getAttribute('aria-expanded')==='true');if(b){e.stopImmediatePropagation();setMobileMenu(b.id==='adminBurger'?'admin':'main',false);b.focus();}}},true);
        if(isAdminPage){
            document.addEventListener('selectionchange',rememberRichSelection);
            setInterval(tickMatchClock,250);
            initSheetsConnection();
        }else if(LEGACY_ADMIN_HASH.test(location.hash)){
            checkHashRoute();
        }else{
            window.addEventListener('offline', () => { publicClockNeedsRead = true; });
            setInterval(tickPublicMatchClocks, 1000);
            mobileScheduleMedia.addEventListener("change",()=>{expandedMatchId=null;renderScheduleTab();});
            renderAllViews();
            checkHashRoute();
            initTrafficCounter();
            initSheetsConnection().finally(()=>{trafficAuthResolved=true;recordTrafficView();});
        }
        window.addEventListener("hashchange", () => {
            checkHashRoute();
            setMobileMenu('main',false);
            if (['guidelines','home','schedule'].includes(activeMainTab)) window.scrollTo({top:0});
        });
        window.addEventListener("keydown", (e) => {
            if (e.key !== "Escape") return;
            if (document.getElementById("playerProfileDialog")?.open) return;
            const confirmDlg = document.getElementById("confirmDialog");
            if (confirmDlg && !confirmDlg.classList.contains("hidden")) {
                confirmDlg.classList.add("hidden");
                confirmDlg.classList.remove("flex");
                return;
            }

        });
