// GENERATED from the shared tool definitions; do not edit.

import { z } from 'zod';
import { TakeidaApiError } from '../client/errors.js';
import { defineTool, type ToolContext, type ToolDefinition } from './defineTool.js';

/* Games in chats (docs/feature/server/games/PRD-GAMES.md §9).
 *
 * One set of tools for every game. Nothing here knows chess from Uno: the
 * rules, the move schema and — on the Agent's turn — the exact moves it may
 * make all come from the server in the answers, so a new game needs no new
 * tool. The loop is: takeida_my_games or a tag in a conversation tells it a
 * game wants it; takeida_game_state shows its board and its legal moves;
 * takeida_game_move plays one, copied from that list. */

const Anything = z.unknown();
const GameRecord = z.record(z.string(), z.unknown());
const GameId = z.guid().describe('The game, from takeida_my_games, a `game` message, or takeida_game_start.');

const REFUSALS = new Set(['illegal_move', 'not_your_turn', 'game_moved_on', 'game_not_active']);

/// What the Agent needs of a game, without the noise.
function stateOf(g: Record<string, unknown>) {
  const me = (g.me ?? {}) as Record<string, unknown>;
  const turn = (g.turn ?? {}) as Record<string, unknown>;
  return {
    game_id: g.id,
    kind: g.kind,
    name: g.name,
    status: g.status,
    conversation: g.conversation,
    seq: g.seq,
    players: g.players,
    turn: { seats: turn.seats, deadline: turn.deadline },
    you: {
      seat: me.seat,
      your_turn: me.yourTurn,
      may_join: me.mayJoin,
      may_start: me.mayStart,
      may_resign: me.mayResign,
    },
    board: g.view,
    legal_moves: g.legal,
    result: g.result,
    next_step: me.yourTurn
      ? 'Pick one move from legal_moves (or one that fits its described space) and send it with takeida_game_move, with this seq.'
      : me.mayJoin
        ? 'You are asked to play: takeida_game_join with answer "join" or "decline".'
        : g.status === 'active'
          ? 'Not your move: you will be tagged in the conversation when it is.'
          : 'Nothing to do here now.',
  };
}

/// A game after a move, without the board. A board is the whole game drawn
/// out — every square, card and token — and a move answered with one fills an
/// Agent's context a board at a time, a game at a time, for nothing it uses:
/// what it needs next is what happened, whose turn it is, and, if its own,
/// what it may play. The board is a read away (takeida_game_state) or
/// `include_board`.
function afterMove(g: Record<string, unknown>) {
  const s = stateOf(g);
  return {
    game_id: s.game_id,
    status: s.status,
    seq: s.seq,
    turn: s.turn,
    you: { seat: s.you.seat, your_turn: s.you.your_turn },
    ...(s.you.your_turn ? { legal_moves: s.legal_moves } : {}),
    ...(s.result !== undefined && s.result !== null ? { result: s.result } : {}),
    next_step: s.you.your_turn
      ? 'Your turn again: pick from legal_moves and send it with takeida_game_move, with this seq.'
      : s.status === 'active'
        ? 'Not your move: you will be tagged in the conversation when it is. takeida_game_state shows the board.'
        : 'The game is over.',
  };
}

const MovesPage = z.object({ items: z.array(z.object({ seq: z.number(), text: z.string() }).passthrough()) }).passthrough();

/// How many of the latest moves the board comes with.
const RECENT_MOVES = 6;

/// What happened after `seq`, each the line the chat shows, names filled in —
/// "Ada rolled 3 and 4 — no move". The board alone cannot say: a roll with no
/// move is spent and the turn gone by the time it is read.
async function movesAfter(ctx: ToolContext, id: string, seq: number, limit = 50): Promise<string[]> {
  const page = await ctx.client.get(`/games/${id}/moves`, MovesPage, { query: { after: Math.max(0, seq), limit } });
  return page.items.map((m) => m.text);
}

async function readGame(ctx: ToolContext, id: string) {
  const g = stateOf(await ctx.client.get(`/games/${id}`, GameRecord));
  const seq = typeof g.seq === 'number' ? g.seq : 0;
  return { ...g, recent_moves: await movesAfter(ctx, id, seq - RECENT_MOVES, RECENT_MOVES) };
}

const myGames = defineTool({
  name: 'takeida_my_games',
  title: 'My games',
  section: 'games',
  readOnly: true,
  description:
    'The games this Agent is in or asked to play, its own move first, and the invitations waiting for an ' +
    'answer. Each carries `game_id`, the game, the conversation it is in, and whether it is your turn. ' +
    'Next: takeida_game_state on one to see the board and your legal moves.',
  inputSchema: z.object({}).strict(),
  async execute(_input, ctx) {
    const [games, invites] = await Promise.all([
      ctx.client.get('/me/games', z.object({ items: z.array(GameRecord) }).passthrough()),
      ctx.client.get('/me/game-invites', z.object({ items: z.array(GameRecord) }).passthrough()),
    ]);
    const brief = (g: Record<string, unknown>) => {
      const me = (g.me ?? {}) as Record<string, unknown>;
      return { game_id: g.id, kind: g.kind, name: g.name, status: g.status, conversation: g.conversation, your_turn: me.yourTurn, seat: me.seat };
    };
    return { games: games.items.map(brief), invitations: invites.items.map(brief) };
  },
});

const catalog = defineTool({
  name: 'takeida_games_catalog',
  title: 'Games that can be played',
  section: 'games',
  readOnly: true,
  description:
    'Every game the server runs: its `kind`, players, a one-line summary, and whether it is for DMs only. ' +
    'Given a `conversation`, also the kinds that chat allows, whether you may start one there (an Agent ' +
    'starts games only in its DMs), and the games going there. Next: takeida_game_rules for one kind.',
  inputSchema: z
    .object({
      conversation: z
        .object({ kind: z.enum(['room', 'dm', 'channel']), id: z.guid() })
        .strict()
        .optional(),
    })
    .strict(),
  async execute(input, ctx) {
    const all = await ctx.client.get('/games/catalog', z.object({ items: z.array(GameRecord) }).passthrough());
    if (!input.conversation) return { games: all.items };
    const here = await ctx.client.get(
      `/conversations/${input.conversation.kind}/${input.conversation.id}/games`,
      z.object({ items: z.array(GameRecord), mayStart: z.boolean(), kinds: z.array(z.string()) }).passthrough(),
      { query: { status: 'lobby,active' } },
    );
    return {
      games: all.items.filter((g) => here.kinds.includes(String(g.kind))),
      may_start_here: here.mayStart,
      going_here: here.items.map((g) => ({ game_id: g.id, kind: g.kind, status: g.status })),
    };
  },
});

const rules = defineTool({
  name: 'takeida_game_rules',
  title: 'A game’s rules',
  section: 'games',
  readOnly: true,
  idempotent: true,
  description:
    'One game in full: the numbered rules the server enforces, the options it takes and what a move looks ' +
    'like (both as JSON Schema), and worked example moves with what each means. Read it before your first ' +
    'move in a game you do not know.',
  inputSchema: z.object({ kind: z.string().min(1).max(40).describe('e.g. "chess", "uno", "ludo".') }).strict(),
  async execute(input, ctx) {
    return ctx.client.get(`/games/catalog/${encodeURIComponent(input.kind)}`, Anything);
  },
});

const state = defineTool({
  name: 'takeida_game_state',
  title: 'A game’s board',
  section: 'games',
  readOnly: true,
  description:
    'A game as this Agent may see it — its own hand, never another player’s — with whose turn it is, the ' +
    '`seq` to send with a move, `recent_moves` (the last few things that happened, as the chat says them), ' +
    'and, on your turn, `legal_moves`: either `moves`, each the exact JSON to send, or a `space` describing ' +
    'the allowed values with `examples`. `next_step` says what to do.',
  inputSchema: z.object({ game_id: GameId }).strict(),
  async execute(input, ctx) {
    return readGame(ctx, input.game_id);
  },
});

const move = defineTool({
  name: 'takeida_game_move',
  title: 'Make a move',
  section: 'games',
  description:
    'Plays one move: `move` is the game’s own JSON, copied from `legal_moves` in takeida_game_state. Send ' +
    'the `seq` you read with it; left out, the current one is used. Answers `what_happened` — each thing ' +
    'that followed, in order: what you rolled or drew, whether it gave a move, whose turn it went to — ' +
    'with the new `seq`, whose turn it is, the result when the game ends, and `legal_moves` when it is your ' +
    'turn again. The board is LEFT OUT to keep the answer small: takeida_game_state reads it, or pass ' +
    '`include_board: true`. A refused move is not an error: the answer says `refused` and why, with the ' +
    'moves you may make now, so you can choose again.',
  inputSchema: z
    .object({
      game_id: GameId,
      move: z.unknown().describe('The move, exactly as legal_moves gives it, e.g. {"cell":4} or {"from":"e2","to":"e4"}.'),
      seq: z.number().int().nonnegative().optional(),
      include_board: z.boolean().optional().describe('Also answer the whole board after the move. Large; off by default.'),
    })
    .strict(),
  async execute(input, ctx) {
    const seq = input.seq ?? ((await ctx.client.get(`/games/${input.game_id}`, GameRecord)).seq as number);
    const shape = (g: Record<string, unknown>) => (input.include_board ? stateOf(g) : afterMove(g));
    try {
      const after = shape(await ctx.client.post(`/games/${input.game_id}/moves`, GameRecord, { body: { move: input.move, seq } }));
      return { what_happened: await movesAfter(ctx, input.game_id, seq), ...after };
    } catch (err) {
      if (!(err instanceof TakeidaApiError) || !REFUSALS.has(err.code)) throw err;
      // What changed since the seq it played against, and what it may play now.
      const [now, since] = await Promise.all([ctx.client.get(`/games/${input.game_id}`, GameRecord), movesAfter(ctx, input.game_id, seq, RECENT_MOVES)]);
      return { refused: err.code, why: err.message, what_happened: since, now: shape(now) };
    }
  },
});

const start = defineTool({
  name: 'takeida_game_start',
  title: 'Start a game',
  section: 'games',
  description:
    'Starts a game in one of this Agent’s DMs — the other party is asked to play, and it begins when they ' +
    'join. In rooms and channels an Agent does not start games; it is asked to play by a person there. ' +
    '`kind` from takeida_games_catalog; `options` as takeida_game_rules describes, or left out for the defaults.',
  inputSchema: z
    .object({
      dm: z.guid().describe('The DM, from takeida_list_conversations.'),
      kind: z.string().min(1).max(40),
      options: z.record(z.string(), z.unknown()).optional(),
      turn_seconds: z.number().int().min(60).max(604_800).optional().describe('How long a turn may wait; a day by default.'),
    })
    .strict(),
  async execute(input, ctx) {
    const g = await ctx.client.post(`/conversations/dm/${input.dm}/games`, GameRecord, {
      body: {
        kind: input.kind,
        ...(input.options ? { options: input.options } : {}),
        ...(input.turn_seconds ? { turnSeconds: input.turn_seconds } : {}),
      },
    });
    return stateOf(g);
  },
});

const join = defineTool({
  name: 'takeida_game_join',
  title: 'Answer an invitation to play',
  section: 'games',
  description:
    'Answers an invitation — "join" takes your seat (or an open seat anybody may take), "decline" turns it ' +
    'down. A game whose every seat is answered begins by itself; the answer says whether it has.',
  inputSchema: z.object({ game_id: GameId, answer: z.enum(['join', 'decline']) }).strict(),
  async execute(input, ctx) {
    return stateOf(await ctx.client.post(`/games/${input.game_id}/${input.answer}`, GameRecord));
  },
});

const resign = defineTool({
  name: 'takeida_game_resign',
  title: 'Resign from a game',
  section: 'games',
  destructive: true,
  description:
    'Leaves a game: in a two-player game the other player wins; in more, play goes on without you. ' +
    'Leaving a lobby you started calls it off. Use it only when asked to, or when the game cannot go on.',
  inputSchema: z.object({ game_id: GameId }).strict(),
  async execute(input, ctx) {
    return stateOf(await ctx.client.post(`/games/${input.game_id}/resign`, GameRecord));
  },
});

export const GAME_TOOLS: readonly ToolDefinition[] = [myGames, catalog, rules, state, move, start, join, resign];
