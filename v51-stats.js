/* Shared by the website and the standalone Apps Script release. */
var SuuV51 = (() => {
    const season = '2026-2027';
    const zone = 'Asia/Ulaanbaatar';
    const aiPrompt = [
        'Дээрх SUU FC футзалын лигийн бодит өгөгдөлд үндэслэн мэргэжлийн спортын сэтгүүлчийн хэв маягаар дэлгэрэнгүй мэдээ бэлтгэ.',
        'Сонирхолтой гарчиг, товч оршил, тоглолт бүрийн өрнөл, гоолын дараалал, онцлох тоглогчид, хожлын мөчүүд, багийн статистик, байрын өөрчлөлт, улирлын үзүүлэлт болон дараагийн тойргийн мэдээллийг оруул.',
        'Тоглогчдын нэр, оноо, гоолын цагийг өөрчлөхгүй. Байхгүй үйл явдал, ишлэл, нөхцөл байдлыг зохиохгүй.'
    ].join('\n\n');
    const warningMessages = {
        SCORE_MISMATCH:'Хадгалсан оноо болон гоолын бүртгэл зөрсөн.',
        UNORDERED_RESULT:'Эцсийн оноо бүртгэгдсэн. Гоолын дараалал тодорхойгүй.',
        MISSING_ASSIST:'Зарим гоолын ассист бүртгэлгүй.',
        MISSING_GOAL_TIME:'Зарим гоолын цаг, хагас бүртгэлгүй.',
        MISSING_CARD_TIME:'Зарим картын цаг, хагас бүртгэлгүй.',
        ROUND_INCOMPLETE:'Тойрог бүрэн дуусаагүй. LIVE дүнг эцсийн статистикт оруулаагүй.',
        MISSING_UPDATE_TIME:'Эх өгөгдлийн шинэчлэгдсэн цаг байхгүй.',
        HISTORICAL_FINISH_TIMES_INCOMPLETE:'Өмнөх зарим тоглолтын дууссан цаг байхгүй. Тайланг тойргийн дарааллаар тооцов.'
    };
    const warning = (code, matchId) => ({code,message:warningMessages[code],...(matchId && {matchId})});
    const labels = {
        A: 'Тойргийн ерөнхий мэдээлэл', B: 'Тоглолт бүрийн дэлгэрэнгүй', C: 'Тоглогчид',
        D: 'Багууд', E: 'Байрын хүснэгт', F: 'Тойргийн онцлох үзүүлэлт', G: 'Дараагийн тойрог'
    };
    const zeroPlayer = () => ({ goals: 0, assists: 0, contributions: 0, yellow: 0, red: 0, ownGoals: 0, winners: 0, equalizers: 0 });
    const clockText = seconds => seconds == null ? 'Бүртгэлгүй' : [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
    const minute = (event, halfSeconds) => {
        if (event.elapsedSeconds == null || !event.half || !halfSeconds) return null;
        const limit = Math.ceil(halfSeconds / 60);
        return Math.min(event.half * limit, Math.max((event.half - 1) * limit + 1, Math.ceil(event.elapsedSeconds / 60)));
    };
    const remaining = (clock, now) => Math.max(0, clock.halfSeconds - Math.floor((clock.elapsedMs + (clock.runningSince == null ? 0 : Math.max(0, now - clock.runningSince))) / 1000));
    const timed = e => [1, 2].includes(e.half) && Number.isInteger(e.halfElapsedSeconds);
    const byTime = (a, b) => a.half - b.half || a.halfElapsedSeconds - b.halfElapsedSeconds;
    // Untimed records retain their original positions and relative order.
    function chronological(events) {
        const known = events.filter(timed).sort(byTime);
        let next = 0;
        return events.map(event => timed(event) ? known[next++] : event);
    }
    const asDate = value => Number.isFinite(value) && value > 0 ? new Date(value).toISOString() : null;
    const participation = (match, team) => match.homeTeam.id === team || match.awayTeam.id === team;
    const resultFor = (match, team) => match.homeTeam.id === team ? match.score : [match.score[1], match.score[0]];

    function matchReport(state, match) {
        const teams = new Map(state.teams.map(t => [t.id, { id: t.id, name: t.name, emoji: t.emoji }]));
        const players = new Map(state.players.map(p => [p.id, { id: p.id, name: p.name, teamId: p.teamId }]));
        const home = teams.get(match.homeTeamId), away = teams.get(match.awayTeamId);
        const sides = [home.id, away.id];
        const halfSeconds = match.clock?.halfSeconds ?? null;
        const round = state.rounds.find(r => r.round === match.round);
        const warnings = [];
        const athleteStats = new Map();
        const athlete = id => {
            if (!athleteStats.has(id)) athleteStats.set(id, { player: players.get(id) ?? { id, name: 'Тоглогч тодорхойгүй', teamId: null }, ...zeroPlayer() });
            return athleteStats.get(id);
        };
        const running = [0, 0];
        const periodScores = [[0, 0], [0, 0]];
        const teamStats = sides.map(() => ({ assists: 0, missingAssists: 0, yellow: 0, red: 0, ownGoals: 0 }));
        const official = [match.reportedHomeScore ?? match.homeScore, match.reportedAwayScore ?? match.awayScore];
        const finalized = match.status === 'finished';
        const hasEvents = ['live', 'finished'].includes(match.status);
        const sourceGoals = chronological(match.goals);
        const backfilled = Array.isArray(match.backfill);
        const complete = !backfilled && sourceGoals.every(g => sides.includes(g.creditedTeamId)) &&
            sides.every((id, i) => sourceGoals.filter(g => g.creditedTeamId === id).length === official[i]);
        const led = new Set(), equalizers = [];
        let priorLeader = -1, switches = 0, winner = null;
        const finalLeader = Math.sign(official[0] - official[1]);
        const winningSide = finalLeader > 0 ? 0 : finalLeader < 0 ? 1 : -1;
        const eventTime = e => ({
            half: e.half ?? null, halfElapsedSeconds: e.halfElapsedSeconds ?? null,
            elapsedSeconds: e.elapsedSeconds ?? null, minute: minute(e, halfSeconds)
        });
        const goals = sourceGoals.map((g, index) => {
            const side = sides.indexOf(g.creditedTeamId);
            const before = Math.sign(running[0] - running[1]);
            if (side >= 0) {
                running[side]++;
                if (g.half === 1 || g.half === 2) periodScores[g.half - 1][side]++;
            }
            const scorer = athlete(g.playerId);
            const goalType = g.isOwnGoal ? 'own_goal' :
                ['normal','penalty','freekick'].includes(g.goalType) ? g.goalType : 'unknown';
            const setPiece = goalType === 'penalty' || goalType === 'freekick';
            const assister = setPiece ? null : players.get(g.assistPlayerId);
            const validAssist = assister && assister.id !== g.playerId && assister.teamId === g.creditedTeamId;
            if (g.isOwnGoal) { scorer.ownGoals++; if (side >= 0) teamStats[side].ownGoals++; }
            else if (side >= 0) {
                scorer.goals++;
                if (validAssist) { athlete(assister.id).assists++; teamStats[side].assists++; }
                else if (!setPiece && g.assistPlayerId !== null) teamStats[side].missingAssists++;
            }
            const after = Math.sign(running[0] - running[1]);
            const leader = after === 0 ? -1 : after > 0 ? 0 : 1;
            if (leader !== -1) {
                if (priorLeader !== -1 && priorLeader !== leader) switches++;
                priorLeader = leader;
                led.add(leader);
            }
            const entry = {
                type: 'goal', id: g.id, order: index + 1, team: teams.get(g.creditedTeamId) ?? null,
                player: scorer.player, isOwnGoal: Boolean(g.isOwnGoal), goalType, score: complete ? [...running] : null,
                assist: g.isOwnGoal ? { status: 'notApplicable' } : validAssist ? { status: 'recorded', player: assister } :
                    { status: setPiece || g.assistPlayerId === null ? 'none' : 'missing' }, ...eventTime(g)
            };
            if (complete && before && !after) {
                equalizers.push(entry);
                if (!g.isOwnGoal) scorer.equalizers++;
            }
            if (finalized && complete && side !== -1 && side === winningSide && running[side] === official[1 - side] + 1) {
                winner = entry;
                if (!g.isOwnGoal) scorer.winners++;
            }
            return entry;
        });
        for(const row of match.backfill || []) {
            const player = players.get(row.playerId);
            const side = sides.indexOf(player?.teamId);
            if(side<0)continue;
            const totals = athlete(player.id);
            totals.goals+=row.goals;
            totals.assists+=row.assists;
            teamStats[side].assists+=row.assists;
        }
        const cards = match.cards.map(c => {
            const player = athlete(c.playerId);
            const side = sides.indexOf(c.teamId);
            player[c.type]++;
            if (side >= 0) teamStats[side][c.type]++;
            return { type: c.type, id: c.id, player: player.player, team: teams.get(c.teamId) ?? null, ...eventTime(c) };
        });
        const missingAssists = teamStats.reduce((n, t) => n + t.missingAssists, 0);
        const missingGoalTimes = goals.filter(g => !timed(g)).length;
        const missingCardTimes = cards.filter(c => !timed(c)).length;
        if (backfilled) warnings.push('UNORDERED_RESULT');
        else if (hasEvents && !complete) warnings.push('SCORE_MISMATCH');
        if (missingAssists) warnings.push('MISSING_ASSIST');
        if (missingGoalTimes) warnings.push('MISSING_GOAL_TIME');
        if (missingCardTimes) warnings.push('MISSING_CARD_TIME');
        const ends = [match.clock?.firstHalfEnd ?? null, match.clock?.secondHalfEnd ?? null];
        const periodKnown = complete && goals.every(g => [1, 2].includes(g.half));
        const playedSeconds = ends.every(Number.isInteger) ? ends[0] + ends[1] : null;
        let durations = null;
        if (finalized && playedSeconds !== null && complete && !missingGoalTimes &&
            goals.every(g => g.halfElapsedSeconds <= ends[g.half - 1])) {
            const current = [0, 0];
            durations = { home: 0, away: 0, tied: 0 };
            for (const half of [1, 2]) {
                let cursor = 0;
                const add = end => {
                    const key = current[0] === current[1] ? 'tied' : current[0] > current[1] ? 'home' : 'away';
                    durations[key] += end - cursor;
                    cursor = end;
                };
                for (const goal of goals.filter(g => g.half === half)) {
                    add(goal.halfElapsedSeconds);
                    current[sides.indexOf(goal.team.id)]++;
                }
                add(ends[half - 1]);
            }
        }
        const playerRows = [...athleteStats.values()].map(p => ({ ...p, contributions: p.goals + p.assists }));
        const leaders = key => {
            const max = Math.max(0, ...playerRows.map(p => p[key]));
            return max ? playerRows.filter(p => p[key] === max).map(p => ({ player: p.player, count: max })) : [];
        };
        const winnerSecondsBeforeEnd = winner && timed(winner) && playedSeconds !== null && winner.halfElapsedSeconds <= ends[winner.half - 1]
            ? ends[winner.half - 1] - winner.halfElapsedSeconds + (winner.half === 1 ? ends[1] : 0) : null;
        return {
            id: match.id, round: match.round, date: round?.dateISO ?? null, scheduledTime: match.time,
            status: match.status, finalized, homeTeam: home, awayTeam: away,
            score: hasEvents ? official : null, recordedScore: hasEvents && !backfilled ? running : null, scoreMatchesEvents: hasEvents && !backfilled ? complete : null,
            ...(backfilled && {backfilled:true}),
            startedAt: asDate(match.clock?.startedAt), finishedAt: asDate(match.finishedAt), halfSeconds, playedSeconds,
            halfTimeScore: hasEvents && periodKnown && ends[0] != null ? periodScores[0] : null,
            firstHalfScore: hasEvents && periodKnown && ends[0] != null ? periodScores[0] : null,
            secondHalfScore: hasEvents && periodKnown && ends[1] != null ? periodScores[1] : null,
            goals, cards, teamStats, players: playerRows, goalLeaders: leaders('goals'), assistLeaders: leaders('assists'),
            firstGoal: complete ? goals[0] ?? null : null, equalizers, leadChanges: hasEvents && complete ? switches : null,
            winner, winnerSecondsBeforeEnd, comeback: finalized && complete ? winningSide !== -1 && led.has(1 - winningSide) : null,
            finalSecondGoals: goals.filter(g => timed(g) && g.halfElapsedSeconds === ends[g.half - 1]),
            leadDuration: durations, warnings
        };
    }

    function standings(teams, matches) {
        const rows = teams.map(team => ({ team, played: 0, wins: 0, draws: 0, losses: 0, gf: 0, ga: 0, gd: 0, points: 0, fairPlay: 0, cleanSheets: 0, form: [] }));
        const ordered = matches.slice().sort((a,b)=>(a.date||'').localeCompare(b.date||'') ||
            a.scheduledTime.localeCompare(b.scheduledTime) || a.round-b.round || a.id.localeCompare(b.id));
        for (const row of rows) for (const m of ordered.filter(m => participation(m, row.team.id))) {
            const [gf, ga] = resultFor(m, row.team.id), side = m.homeTeam.id === row.team.id ? 0 : 1;
            row.played++; row.gf += gf; row.ga += ga; row.gd += gf - ga;
            row.wins += +(gf > ga); row.draws += +(gf === ga); row.losses += +(gf < ga);
            row.points += gf > ga ? 3 : gf === ga ? 1 : 0;
            row.fairPlay -= m.teamStats[side].yellow + 3 * m.teamStats[side].red;
            row.cleanSheets += +(ga === 0);
            row.form.push(gf > ga ? 'W' : gf === ga ? 'D' : 'L');
        }
        const compare = (a, b) => b.points - a.points || b.gd - a.gd || b.gf - a.gf;
        const groups = new Map();
        for (const row of rows) {
            const key = [row.points, row.gd, row.gf].join(':');
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(row.team.id);
        }
        const mini = new Map();
        for (const ids of groups.values()) for (const id of ids) {
            const results = matches.filter(m => ids.includes(m.homeTeam.id) && ids.includes(m.awayTeam.id) && participation(m, id));
            mini.set(id, results.reduce((a, m) => {
                const [gf, ga] = resultFor(m, id);
                return { points: a.points + (gf > ga ? 3 : gf === ga ? 1 : 0), gd: a.gd + gf - ga, gf: a.gf + gf };
            }, { points: 0, gd: 0, gf: 0 }));
        }
        return rows.sort((a, b) => compare(a, b) || compare(mini.get(a.team.id), mini.get(b.team.id)) ||
            b.fairPlay - a.fairPlay || a.team.id.localeCompare(b.team.id)).map((r, i) => ({ ...r, place: i + 1 }));
    }

    const count = (list, read) => list.reduce((sum, x) => sum + read(x), 0);
    const maximum = (list, read) => {
        const max = Math.max(0, ...list.map(read));
        return max ? list.filter(x => read(x) === max) : [];
    };
    const pair = (m, a, b) => participation(m, a) && participation(m, b);
    const summary = m => ({ date: m.date, round: m.round, home: m.homeTeam.name, away: m.awayTeam.name, score: m.score });
    const playerTotals = (matches, id) => matches.reduce((total, m) => {
        const p = m.players.find(p => p.player.id === id);
        if (p) Object.keys(total).forEach(k => { total[k] += p[k]; });
        return total;
    }, zeroPlayer());

    function report(state, options = {}) {
        const matches = state.matches.map(m => matchReport(state, m)).sort((a, b) =>
            a.round - b.round || a.scheduledTime.localeCompare(b.scheduledTime) || a.id.localeCompare(b.id));
        const teams = state.teams.map(({ id, name, emoji }) => ({ id, name, emoji }));
        const rounds = state.rounds.slice().sort((a, b) => a.dateISO.localeCompare(b.dateISO) || a.round - b.round);
        const roundMatches = r => matches.filter(m => m.round === r.round);
        const complete = r => Boolean(roundMatches(r).length && roundMatches(r).every(m => m.finalized));
        const future = rounds.find(r => r.dateISO && r.dateISO >= options.today && roundMatches(r).some(m => m.status === 'upcoming') &&
            !roundMatches(r).some(m => m.finalized || m.status === 'live'));
        const selection = options.select || 'round';
        const r = selection === 'next' ? future : selection === 'latestComplete' ? rounds.filter(complete).pop() :
            rounds.find(row => row.round === Number(options.round));
        if (!r) return { ok: false, code: selection === 'next' ? 'NO_NEXT_ROUND' : selection === 'latestComplete' ? 'NO_COMPLETE_ROUND' : 'ROUND_NOT_FOUND' };
        const current = roundMatches(r);
        const done = current.filter(m => m.finalized);
        const before = matches.filter(m => m.finalized && m.round < r.round);
        const through = [...before, ...done];
        const previousRound = Math.max(0, ...rounds.filter(x => x.round < r.round).map(x => x.round));
        const previous = before.filter(m => m.round === previousRound);
        const prevTable = standings(teams, before), table = standings(teams, through);
        const counts = Object.fromEntries(['finished','live','upcoming','postponed'].map(s => [s, current.filter(m => m.status === s).length]));
        const allFinished = complete(r);
        const result = {
            ok: true, season,
            round: { id: season + ':r' + String(r.round).padStart(2, '0'), number: r.round, date: r.dateISO,
                status: allFinished ? 'complete' : counts.finished || counts.live ? 'in_progress' : 'scheduled',
                allMatchesFinished: allFinished, matches: { total: current.length, ...counts } },
            metadata: { schemaVersion: 1, databaseRevision: state.revision, dataUpdatedAt: asDate(state.updatedAt), timeZone: zone },
            warnings: current.flatMap(m => m.warnings.map(code => warning(code,m.id)))
        };
        if (counts.finished < current.length) result.warnings.push(warning('ROUND_INCOMPLETE'));
        if (!result.metadata.dataUpdatedAt) result.warnings.push(warning('MISSING_UPDATE_TIME'));
        if (options.view === 'status') return result;

        const players = state.players.map(({ id, name, teamId }) => {
            const matchRows = done.filter(m => participation(m, teamId) || m.players.some(p => p.player.id === id));
            const seasonMatches = through.map(m => m.players.find(p => p.player.id === id)?.goals ?? 0);
            return { id, name, team: teams.find(t => t.id === teamId), round: playerTotals(done, id), season: playerTotals(through, id),
                previous: playerTotals(previous, id), matches: matchRows.map(m => ({ match: summary(m), ...playerTotals([m], id) })),
                doubles: seasonMatches.filter(n => n === 2).length, hatTricks: seasonMatches.filter(n => n === 3).length,
                fourPlus: seasonMatches.filter(n => n >= 4).length };
        });
        for (const key of ['goals', 'assists']) players.filter(p => p.season[key] > 0)
            .sort((a, b) => b.season[key] - a.season[key] || b.season.goals - a.season.goals || a.name.localeCompare(b.name))
            .forEach((p, i) => { p[key + 'Rank'] = i + 1; });
        const roundTable = standings(teams, done), previousTable = standings(teams, previous);
        const teamRows = table.map(row => {
            const seasonRow = { ...row, form: row.form.slice(-5) };
            const streak = fn => {
                let n = 0;
                for (const item of row.form.slice().reverse()) { if (!fn(item)) break; n++; }
                return n;
            };
            const roundRow = roundTable.find(t => t.team.id === row.team.id);
            return { team: row.team, season: seasonRow, round: roundRow, previous: previousTable.find(t => t.team.id === row.team.id),
                averageGoals: roundRow.played ? roundRow.gf / roundRow.played : null,
                streaks: { wins: streak(s => s === 'W'), losses: streak(s => s === 'L'), unbeaten: streak(s => s !== 'L') },
                headToHead: through.filter(m => participation(m, row.team.id)).map(summary) };
        });
        const tableRows = table.map(row => {
            const earlier = prevTable.find(t => t.team.id === row.team.id);
            return { ...row, priorPlace: earlier.place, placeChange: earlier.place - row.place, pointsAdded: row.points - earlier.points,
                pointsBehind: table[0].points - row.points };
        });
        const timedGoals = done.flatMap(m => m.goals.filter(timed).map(g => ({ matchId: m.id, ...g })));
        const closeGoals = done.flatMap(m => m.goals.slice(1).flatMap((g, i) => {
            const prior = m.goals[i];
            if (!timed(g) || !timed(prior) || g.half !== prior.half || g.team?.id !== prior.team?.id) return [];
            return [{ matchId: m.id, team: g.team, first: prior, second: g, seconds: g.halfElapsedSeconds - prior.halfElapsedSeconds }];
        }));
        const extreme = (entries, read, ascending) => {
            if (!entries.length) return [];
            const value = (ascending ? Math.min : Math.max)(...entries.map(read));
            return entries.filter(e => read(e) === value);
        };
        const goalsTotal = count(done, m => m.score[0] + m.score[1]);
        const priorMax = Math.max(0, ...before.map(m => m.score[0] + m.score[1]));
        const nextRound = rounds.find(x => x.round > r.round);
        if (before.some(m => !m.finishedAt)) result.warnings.push(warning('HISTORICAL_FINISH_TIMES_INCOMPLETE'));
        result.sections = {
            A: { league: state.settings?.leagueTitle || 'SUU FC FUTSAL LEAGUE', season, ...result.round,
                playedTeams: teams.filter(t => current.some(m => (m.finalized || m.status==='live') && participation(m, t.id))), resting: teams.find(t => t.id === r.resting) ?? null,
                goals: goalsTotal, assists: count(done, m => count(m.teamStats, t => t.assists)),
                missingAssists: count(done, m => count(m.teamStats, t => t.missingAssists)),
                yellow: count(done, m => count(m.teamStats, t => t.yellow)), red: count(done, m => count(m.teamStats, t => t.red)),
                ownGoals: count(done, m => count(m.teamStats, t => t.ownGoals)), averageGoals: done.length ? goalsTotal / done.length : null },
            B: current, C: players, D: teamRows, E: tableRows,
            F: { mostGoalsMatch: maximum(done, m => m.score[0] + m.score[1]).map(summary),
                largestWin: maximum(done, m => Math.abs(m.score[0] - m.score[1])).map(summary),
                fastestGoals: extreme(timedGoals, g => g.elapsedSeconds, true), latestGoals: extreme(timedGoals, g => g.elapsedSeconds, false),
                fastestConsecutiveGoals: extreme(closeGoals, g => g.seconds, true),
                timedGoals: timedGoals.length, goalsRecorded: count(done, m => m.backfilled ? count(m.players,p=>p.goals) : m.goals.length),
                winningGoals: done.filter(m => m.winner).map(m => ({ match: summary(m), goal: m.winner })),
                comebacks: done.filter(m => m.comeback).map(summary),
                scorers: maximum(players, p => p.round.goals).map(p => ({ name: p.name, goals: p.round.goals })),
                assistLeaders: maximum(players, p => p.round.assists).map(p => ({ name: p.name, assists: p.round.assists })),
                contributionLeaders: maximum(players, p => p.round.contributions).map(p => ({ name: p.name, contributions: p.round.contributions })),
                multipleGoals: done.flatMap(m => m.players.filter(p => p.goals >= 2).map(p => ({ match: summary(m), player: p.player, goals: p.goals }))),
                mostGoalsTeam: maximum(roundTable, t => t.gf).map(t => t.team),
                fewestConceded: extreme(roundTable.filter(t => t.played), t => t.ga, true).map(t => ({ team: t.team, conceded: t.ga })),
                cleanSheets: roundTable.filter(t => t.cleanSheets).map(t => ({ team: t.team, count: t.cleanSheets })),
                biggestClimb: maximum(tableRows, t => t.placeChange).map(t => ({ team: t.team, places: t.placeChange })),
                records: {
                    matchGoals: maximum(done.filter(m => m.score[0] + m.score[1] > priorMax), m => m.score[0] + m.score[1]).map(summary),
                    winningMargin: maximum(done.filter(m=>Math.abs(m.score[0]-m.score[1]) >
                        Math.max(0,...before.map(p=>Math.abs(p.score[0]-p.score[1])))),m=>Math.abs(m.score[0]-m.score[1])).map(summary),
                    playerGoals: maximum(done.flatMap(m=>m.players.filter(p=>p.goals >
                        Math.max(0,...before.flatMap(previous=>previous.players.map(row=>row.goals))))
                        .map(p=>({match:summary(m),player:p.player,goals:p.goals}))),p=>p.goals),
                    fastestGoal: before.length && before.every(m=>m.scoreMatchesEvents && m.goals.every(timed))
                        ? extreme(timedGoals.filter(g=>g.elapsedSeconds<Math.min(Infinity,...before.flatMap(m=>m.goals.map(p=>p.elapsedSeconds)))),g=>g.elapsedSeconds,true)
                        : []
                },
                priorRound: { number: previousRound || null, finished: previous.length, goals: count(previous, m => m.score[0] + m.score[1]) } },
            G: nextRound ? { number: nextRound.round, date: nextRound.dateISO, resting: teams.find(t => t.id === nextRound.resting) ?? null,
                matches: roundMatches(nextRound).map(m => ({ time: m.scheduledTime, home: m.homeTeam, away: m.awayTeam,
                    headToHead: through.filter(prior => pair(prior, m.homeTeam.id, m.awayTeam.id)).map(summary),
                    standings: table.filter(t => participation(m, t.team.id)).map(t => ({ team: t.team, place: t.place, points: t.points, form: t.form.slice(-5) })) })) } : null
        };
        return result;
    }

    // Build full Markdown from the same public projection, including every selected record.
    const fieldLabels = { id:'ID', goals:'Гоол', assists:'Ассист', contributions:'Гоол + ассист', yellow:'Шар карт', red:'Улаан карт',
        score:'Оноо', team:'Баг', player:'Тоглогч', name:'Нэр', status:'Төлөв', date:'Огноо', scheduledTime:'Тоглолтын цаг',
        round:'Тойрог', season:'Улирал', played:'Тоглолт', points:'Оноо', form:'Форм', warnings:'Анхааруулга',
        startedAt:'Эхэлсэн', finishedAt:'Дууссан', elapsedSeconds:'Нийт секунд', halfElapsedSeconds:'Хагасын секунд',
        half:'Хагас', halfTimeScore:'Завсарлагын оноо', firstHalfScore:'I хагас', secondHalfScore:'II хагас',
        ownGoals:'Авто гоол', isOwnGoal:'Авто гоол', wins:'Хожил', draws:'Тэнцээ', losses:'Хожигдол', gf:'Оруулсан гоол', ga:'Алдсан гоол' };
    const markdownText = value => String(value).replace(/[\\`*_{}\[\]<>#|]/g, '\\$&').replace(/[\r\n]+/g, ' ');
    const scalar = value => value == null ? 'Бүртгэлгүй' : value === true ? 'Тийм' : value === false ? 'Үгүй' : markdownText(value);
    const localDate = value => value == null ? 'Бүртгэлгүй' :
        new Date(new Date(value).getTime() + 8 * 3600000).toISOString().replace('T', ' ').slice(0, 19) + ' +08:00';
    function markdown(reportData, selected = Object.keys(labels), compact = false, generatedAt = Date.now()) {
        const lines = ['# SUU FC — ' + reportData.season + ' — ' + reportData.round.number + '-р тойрог', '',
            '- Үүсгэсэн: ' + localDate(generatedAt), '- Шинэчлэгдсэн: ' + localDate(reportData.metadata.dataUpdatedAt),
            '- Revision: ' + reportData.metadata.databaseRevision, '- Тойргийн ID: ' + reportData.round.id, ''];
        const summarize = (key, entry) => {
            if (key === 'B') return {homeTeam:entry.homeTeam,awayTeam:entry.awayTeam,scheduledTime:entry.scheduledTime,status:entry.status,
                score:entry.score,halfTimeScore:entry.halfTimeScore,goals:entry.goals,cards:entry.cards,winner:entry.winner};
            if (key === 'C') return {name:entry.name,team:entry.team,round:entry.round,season:entry.season};
            if (key === 'D') return {team:entry.team,round:entry.round,season:entry.season};
            if (key === 'E') return {team:entry.team,priorPlace:entry.priorPlace,place:entry.place,points:entry.points,pointsAdded:entry.pointsAdded};
            return entry;
        };
        const walk = (value, depth = 0) => {
            if (value == null || typeof value !== 'object') return scalar(value);
            if (Array.isArray(value)) return value.length ? value.map(v => walk(v, depth + 1)).join(compact ? '; ' : '\n' + '  '.repeat(depth) + '- ') : 'Бүртгэл алга';
            if ('name' in value && ('emoji' in value || 'teamId' in value)) return [value.emoji, markdownText(value.name)].filter(Boolean).join(' ');
            return Object.entries(value).filter(([key]) => !['id','teamId','emoji','recordedScore'].includes(key))
                .map(([key, child]) => (fieldLabels[key] || key) + ': ' +
                    (key.endsWith('At') ? localDate(child) : key === 'elapsedSeconds' ? clockText(child) : walk(child, depth + 1))).join(compact ? '; ' : ' · ');
        };
        if (reportData.warnings.length) lines.push('## Анхааруулга', ...reportData.warnings.map(w => '- ' + walk(w)), '');
        for (const key of selected) {
            if (!Object.prototype.hasOwnProperty.call(labels, key)) continue;
            lines.push('## ' + key + '. ' + labels[key], '');
            const value = reportData.sections[key];
            if (key === 'B') for (const match of value) {
                lines.push('### ' + markdownText(match.scheduledTime + ' · ' + match.homeTeam.name + ' – ' + match.awayTeam.name), '');
                const details = compact ? summarize(key,match) : match;
                const {goals,cards,players,...overview}=details;
                lines.push('- ' + walk(overview), '');
                for (const event of goals) lines.push('- ⚽ ' + walk(event));
                for (const event of cards) lines.push('- ' + (event.type==='red'?'🟥 ':'🟨 ') + walk(event));
                if (players?.length) {
                    lines.push('', '#### Тоглогчдын бүртгэл', '');
                    players.forEach(player=>lines.push('- ' + walk(player)));
                }
                lines.push('');
            } else if (Array.isArray(value)) value.forEach(item => lines.push('- ' + walk(compact ? summarize(key,item) : item)));
            else lines.push('- ' + walk(value));
            lines.push('');
        }
        return lines.concat('## AI-д өгөх заавар', '', aiPrompt, '').join('\n');
    }

    return { season, zone, labels, clockText, minute, remaining, chronological, matchReport, standings, report, markdown };
})();
