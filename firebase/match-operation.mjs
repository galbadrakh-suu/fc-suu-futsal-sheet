const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value);
const failure = (code, message) => Object.assign(new Error(message), { code });
const scoreFields = ['status', 'homeScore', 'awayScore', 'goals', 'cards'];
const setupFields = ['time', 'round', 'homeTeamId', 'awayTeamId'];
const goalFields = ['id', 'creditedTeamId', 'playerId', 'isOwnGoal', 'goalType', 'assistPlayerId', 'half', 'halfElapsedSeconds'];
const cardFields = ['id', 'teamId', 'playerId', 'type', 'half', 'halfElapsedSeconds'];

function readPatch(patch, role) {
    const permitted = role === 'superadmin' ? [...scoreFields, ...setupFields] : scoreFields;
    const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
    if (!record(patch) || !Object.keys(patch).every(key => permitted.includes(key))) {
        throw failure('FORBIDDEN', 'This match field cannot be edited.');
    }
    for (const [field, allowed] of [['goals', goalFields], ['cards', cardFields]]) {
        if (!(field in patch)) continue;
        if (!Array.isArray(patch[field]) || patch[field].some(event =>
            !record(event) || !Object.keys(event).every(key => allowed.includes(key)) ||
            (field === 'goals' && typeof event.isOwnGoal !== 'boolean'))) {
            throw failure('VALIDATION', 'Invalid match event.');
        }
    }
    return patch;
}

export function prepareMatch(actor, input, projectId, digest) {
    if (actor.aud !== projectId || actor.iss !== 'https://securetoken.google.com/' + projectId ||
        actor.sub !== actor.uid || !actor.email_verified || !['password', 'google.com'].includes(actor.firebase?.sign_in_provider) ||
        typeof actor.uid !== 'string' || !actor.uid || actor.uid.length > 128 || actor.uid.includes('/')) {
        throw failure('AUTH', 'A verified DEV Firebase account is required.');
    }
    const { matchId, saveId, baseRevision, command, clockVersion, halfMinutes } = input;
    const fields = command === 'save' ? ['matchId', 'saveId', 'baseRevision', 'command', 'patch'] :
        ['matchId', 'saveId', 'baseRevision', 'command', 'clockVersion', 'halfMinutes'];
    if (!validId(matchId) || !validId(saveId) || !Number.isSafeInteger(baseRevision) || baseRevision < 0 ||
        !Object.keys(input).every(key => fields.includes(key)) ||
        (command !== 'save' && (!Number.isSafeInteger(clockVersion) || clockVersion < 0 ||
            (halfMinutes !== undefined && (command !== 'start' || !Number.isInteger(halfMinutes))))) ||
        !['save', 'start', 'pause', 'resume', 'restart', 'halfTime', 'secondHalf', 'finish', 'reopen', 'reset'].includes(command)) {
        throw failure('VALIDATION', 'Invalid match command.');
    }
    const ref = 'devMatches/' + matchId;
    const receiptId = digest(JSON.stringify([actor.uid, saveId]));
    const receipt = ref + '/receipts/' + receiptId;
    const baseline = ref + '/versions/' + baseRevision;
    return { ref, receiptId, receipt, baseline, paths: [
        'adminRoles/' + actor.uid, ref, receipt, baseline, 'league/public'
    ] };
}

export function planMatch({ actor, input, prepared, documents, tx, at, domainFor, digest }) {
    const { matchId, baseRevision, command, clockVersion, halfMinutes, patch } = input;
    const { ref, receiptId, receipt, baseline } = prepared;
    const [roleDoc, matchDoc, saved, baseDoc, directory] = documents;
    const role = roleDoc?.role;
    if (role !== 'superadmin' && role !== 'scoreadmin') throw failure('FORBIDDEN', 'Editor role required.');
    const current = matchDoc;
    if (!current) throw failure('NOT_FOUND', 'Match not found.');
    const domain = domainFor(current, at);
    const signature = digest(domain.canonical_(input));
    if (saved) {
        const prior = saved;
        if (prior.signature !== signature) throw failure('SAVE_ID_REUSED', 'Use a new save ID for a different command.');
        return prior.result;
    }
    const problem = domain.checkMatchPermission_(current.match, { role }, at);
    if (problem) throw failure(problem.code, problem.error);
    if (baseRevision > current.revision) throw failure('REVISION', 'Refresh the match.');
    const remember = result => {
        tx.create(receipt, { signature, result, at });
        return result;
    };
    const archive = (reason, proposed) => {
        const archiveId = digest(JSON.stringify([matchId, receiptId]));
        tx.create('devMatchArchives/' + archiveId, {
            matchId, actor: actor.uid, baseRevision, currentRevision: current.revision, proposed, reason, at
        });
        return remember({ ok: false, code: 'CONFLICT', revision: current.revision, archiveId });
    };

    let match;
    if (command !== 'save') {
        if (baseRevision !== current.revision || clockVersion !== (current.match.clock?.version ?? 0)) {
            return archive('Timer revision changed.', { command, clockVersion: clockVersion ?? null, halfMinutes: halfMinutes ?? null });
        }
        const result = domain.timerAction_({ matchId, requestId: receiptId, baseRevision, clockVersion, command, halfMinutes },
            { role, username: actor.uid });
        if (!result.ok) throw failure(result.code ?? 'VALIDATION', result.error);
        match = result.data.matches[0];
    } else {
        const base = baseRevision === current.revision ? current.match : baseDoc?.match;
        if (!base) throw failure('REVISION', 'The saved baseline is unavailable.');
        const edits = readPatch(patch, role);
        const proposed = { ...domain.clone_(base), ...edits };
        const validate = value => domain.validateState_({
            ...domain.clone_(directory), settings: {}, matches: [domain.clone_(value)],
            prizes: { teamFeeTotal: 0, companySupport: 0, championPrize: 0, topScorerPrize: 0 }
        }).matches[0];
        const normalize = (value, previous) => {
            const next = validate(value);
            domain.normalizeMatchV51_(next, previous, at);
            if ('goals' in edits && previous.goals.length && next.goals.length === 0) {
                next.homeScore = 0;
                next.awayScore = 0;
            }
            return next;
        };
        const validated = normalize(proposed, base);
        if (baseRevision === current.revision) match = validated;
        else {
            try {
                const merged = domain.mergeValue_(base, validated, current.match, 'match');
                match = normalize(merged, current.match);
            } catch (error) {
                if (!['MergeConflict', 'ValidationError'].includes(error.name)) throw error;
                return archive(error.message, validated);
            }
        }
    }

    if (domain.equal_(current.match, match)) return remember({ ok: true, revision: current.revision, match: current.match });
    const revision = current.revision + 1;
    const next = { match: JSON.parse(JSON.stringify(match)), revision, updatedAt: at };
    if (baseRevision === current.revision && !baseDoc) tx.create(baseline, { match: current.match });
    tx.create(ref + '/versions/' + revision, { match: next.match });
    tx.set(ref, next);
    return remember({ ok: true, revision, match: next.match });
}
