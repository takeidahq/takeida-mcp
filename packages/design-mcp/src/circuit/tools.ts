// GENERATED from the shared tool definitions; do not edit.

import { z } from 'zod';
import { TakeidaApiError } from '../client/errors.js';
import type { DesignContext, DesignTool } from '../design/tools.js';

/* The circuit tools (Circuit feature spec, "MCP tools"): an Agent finding
 * parts in the library and looking at what a circuit holds. Phase 1, reads
 * only, each built on a server endpoint already on main:
 *
 *   circuit_find_parts   GET /o/:org/design/parts
 *   circuit_get_part     GET /o/:org/design/parts/:partId
 *   circuit_inspect      GET …/lines/:lid/circuits, …/circuits/:cid/items(/:nodeId)
 *
 * `circuit_read` waits for nets: an Agent reading a schematic without them
 * would reason about connectivity that is not there.
 *
 * The server decides everything: which parts the caller sees (a part it may
 * not see answers exactly as one that does not exist), whether Circuits is on
 * for it, and who may read the line. These tools shape requests and answers.
 *
 * ONE DEFINITION, THREE HOMES. This file is the only one to edit, in the shared
 * tool definitions; the generator writes it beside the design tools in the
 * connector, design-mcp and the plugin (`src/circuit/tools.ts`).
 * They run in the design tools' context and are listed in their own section,
 * `circuit` (design/tools.ts, DESIGN_CATEGORIES). Only types come from the
 * design tools, so the two files never load each other in a cycle. */

const tool = <I extends z.ZodTypeAny>(def: DesignTool<I>): DesignTool<I> => def;
const enc = encodeURIComponent;
/// One action's input handed to the tool that runs it: its own schema already
/// checked the fields above, so the hand-over is typed by the tool it reaches.
/// A function rather than an inline `as never`, which some hosts' lint called
/// unnecessary where `execute` takes a looser type.
const subInput = (v: unknown): never => v as never;

const FileId = z.guid().describe('The file id, from design_open_file.');
const LineId = z
  .guid()
  .optional()
  .describe('A line of the file: main, or one of its drafts. Main when absent. Ids are in design_open_file’s `lines`.');
const PartId = z.guid().describe('The part id, from design_circuit find_parts.');
/// The library is per organisation: Yours and Imported are the one the path
/// names, and the server binds the request to it after checking this Agent's
/// standing there. Never taken from anything but this argument.
///
/// The server's own Slug (in the server's contracts, `Slug`, the param of its
/// OrgParams), copied exactly: the hosts don't depend on the server's contracts. It also keeps "." and ".." out of the path, which
/// `new URL()` would otherwise fold into another route.
const Organization = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'lowercase letters, digits and single hyphens')
  .describe('The organisation whose library to search, by slug: a project’s `organization.slug` from design_list_projects. System parts come back in any of them.');

/// A circuit or item id: a design node id, `<session>:<counter>`, two decimal
/// numbers without signs or leading zeros (the design engine's parse_id). Anchored, so no dot segment, slash or
/// escape reaches the path.
const NodeId = z
  .string()
  .min(3)
  .max(32)
  .regex(/^(?:0|[1-9][0-9]{0,18}):(?:0|[1-9][0-9]{0,18})$/, 'a node id, like "9:1"');
/// A reference designator (`U1`, `R12`, `#PWR01`, `U?` before annotation).
/// The server's query takes any string up to 64; this one is sent only as a
/// query value, never in the path.
const Reference = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z#][A-Za-z0-9_#?]*$/, 'a reference designator, like "U1" or "R12"');

// The server's answers, checked at the boundary but kept whole. An id the
// server returns goes into the next path, so it is held to the same pattern
// as an argument: main's line id and a reference hit's id (#672).
const Obj = z.object({}).passthrough();
const Item = z.object({ id: NodeId, type: z.string() }).passthrough();
const FileDetail = z.object({ mainLineId: z.guid() }).passthrough();
const CircuitList = z.object({ seq: z.number().int().optional(), circuits: z.array(z.object({ id: z.string() }).passthrough()) }).passthrough();

const lineOf = async (ctx: DesignContext, fileId: string, lineId: string | undefined) =>
  lineId ?? (await ctx.client.get(`/design/files/${enc(fileId)}`, FileDetail)).mainLineId;

const findParts = tool({
  name: 'circuit_find_parts',
  category: 'circuit',
  title: 'Find parts',
  readOnly: true,
  idempotent: true,
  description:
    'Search the parts library of an `organization`: System (the shipped library), Yours (that organisation’s) and ' +
    'Imported. Use the organisation of the project you are designing in. `query` ' +
    'matches words in any order (e.g. "ldo 3.3v", "usb c receptacle"); without it, parts are browsed by name. ' +
    'Narrow with `scope`, `source`, `source_library` (exactly, e.g. "Regulator_Linear"), `package` (exactly, ' +
    'e.g. "SOT-223-3") and a pin count range. Power symbols (+3V3, GND) name a net, not a part, so they are left ' +
    'out unless `include_power` is true. Each hit has its `id`: pass it to design_circuit get_part for the symbol, pins, ' +
    'footprint and licence. Pass `next` as `cursor` for the next page. `scope` "imported" returns nothing today: ' +
    'imported parts belong to a file, which this tool does not take yet, so an empty answer there does not mean ' +
    'none exist.',
  inputSchema: z
    .object({
      organization: Organization,
      query: z.string().max(200).optional().describe('Words to find, in any order. Browses by name when absent.'),
      scope: z.enum(['all', 'system', 'yours', 'imported']).optional().describe('Which library. All when absent.'),
      source: z.enum(['kicad', 'sparkfun', 'digikey']).optional().describe('Where the part came from.'),
      source_library: z.string().min(1).max(128).optional().describe('The source library, exactly: "Device", "Regulator_Linear".'),
      package: z.string().min(1).max(256).optional().describe('The package, exactly: "SOT-223-3".'),
      min_pins: z.number().int().min(0).max(100_000).optional(),
      max_pins: z.number().int().min(0).max(100_000).optional(),
      include_power: z.boolean().optional().describe('Include power symbols (+3V3, GND). Off when absent.'),
      limit: z.number().int().min(1).max(50).optional().describe('Hits per page, at most 50.'),
      cursor: z.string().max(400).optional().describe('The `next` of the page before.'),
    })
    .strict(),
  async execute(input, ctx) {
    return ctx.client.get(`/o/${enc(input.organization)}/design/parts`, z.object({ parts: z.array(Obj), next: z.string().nullable() }).passthrough(), {
      query: {
        q: input.query,
        scope: input.scope,
        source: input.source,
        sourceLibrary: input.source_library,
        package: input.package,
        minPins: input.min_pins,
        maxPins: input.max_pins,
        includePower: input.include_power,
        limit: input.limit ?? Math.min(ctx.maxResults, 50),
        cursor: input.cursor,
      },
    });
  },
});

const getPart = tool({
  name: 'circuit_get_part',
  category: 'circuit',
  title: 'Read a part',
  readOnly: true,
  idempotent: true,
  description:
    'One part from the library, whole, at its current version: its symbol and pins (number, name, electrical ' +
    'type), footprint references, fields, SPICE model status and licence (SPDX, with any attribution the licence ' +
    'asks for). `body` is the part as Circuit part JSON. A part this Agent may not see answers as one that does ' +
    'not exist. Find ids with design_circuit find_parts, in the same `organization`.',
  inputSchema: z.object({ organization: Organization, part: PartId }).strict(),
  async execute(input, ctx) {
    return ctx.client.get(`/o/${enc(input.organization)}/design/parts/${enc(input.part)}`, Obj);
  },
});

const inspect = tool({
  name: 'circuit_inspect',
  category: 'circuit',
  title: 'Inspect a circuit',
  readOnly: true,
  idempotent: true,
  description:
    'Look at the circuits in a design file, from the whole down to one item. With only `file` (and `line` for a ' +
    'draft): the circuits on that line, each with its id, its sheets and how many items of each type it holds. ' +
    'Add `circuit` and `reference` (e.g. "U1", any case) for that part in detail: its fields (Value, Footprint, ' +
    'Datasheet…), its pins with number, name, electrical type and no-connect, and its other units. Add `circuit` ' +
    'and `item` (a node id) for any one item: a symbol as above, or a pin or pad with its owner. Phase 1 reads the ' +
    'schematic: there are no nets yet, so nothing here says what a pin is connected to.',
  inputSchema: z
    .object({
      file: FileId,
      line: LineId,
      circuit: NodeId.optional().describe('The circuit id, from design_circuit inspect with only `file`.'),
      reference: Reference.optional().describe('A reference designator, e.g. "U1" or "R12". Needs `circuit`.'),
      item: NodeId.optional().describe('A node id in the circuit. Needs `circuit`.'),
    })
    .strict()
    .refine((i) => !(i.reference !== undefined && i.item !== undefined), { message: 'Give `reference` or `item`, not both.' })
    .refine((i) => i.circuit !== undefined || (i.reference === undefined && i.item === undefined), {
      message: '`reference` and `item` need `circuit`: list the circuits first, with only `file`.',
    }),
  async execute(input, ctx) {
    const line = await lineOf(ctx, input.file, input.line);
    const base = `/design/files/${enc(input.file)}/lines/${enc(line)}/circuits`;
    if (input.circuit === undefined) {
      const out = await ctx.client.get(base, CircuitList);
      if (out.circuits.length > 0) return out;
      return { ...out, hint: 'No circuits on this line. A circuit made in a draft is only there: give the draft’s id as `line`.' };
    }
    const circuit = `${base}/${enc(input.circuit)}`;
    if (input.item !== undefined) return ctx.client.get(`${circuit}/items/${enc(input.item)}`, Obj);
    if (input.reference !== undefined) {
      // A part is found by its symbol; its pins and other units come with the
      // first unit's inspection.
      const { items } = await ctx.client.get(`${circuit}/items`, z.object({ items: z.array(Item) }).passthrough(), {
        query: { reference: input.reference, type: 'SYMBOL', limit: 1 },
      });
      const first = items[0];
      if (first) return ctx.client.get(`${circuit}/items/${enc(first.id)}`, Obj);
      return { found: false, reference: input.reference, hint: 'No symbol with that reference in this circuit. Inspect the circuit alone for its sheets and counts.' };
    }
    // The circuit alone: its summary, from the line's list.
    const { seq, circuits } = await ctx.client.get(base, CircuitList);
    const found = circuits.find((c) => c.id === input.circuit);
    if (found) return { lineId: line, ...(seq !== undefined ? { seq } : {}), circuit: found };
    // As the server answers a missing circuit when `item` or `reference` is
    // given: an error whose next step is the line's list.
    throw new TakeidaApiError(404, 'not_found', `No circuit ${input.circuit} on this line (${circuits.length} there)`, null, null, []);
  },
});


const Value = z.union([z.number(), z.string().min(1).max(40)]);
/// The simulation the server runs (its contract: server/src/services/simulation/request.ts). The server checks
/// every member; this says what each one is.
const Simulation = z
  .object({
    analysis: z
      .object({
        type: z.enum(['op', 'tran', 'ac', 'dc']).describe('op: the operating point. tran: over time. ac: a frequency sweep. dc: a sweep of one source.'),
        tstep: Value.optional().describe('tran: the step, e.g. "1u".'),
        tstop: Value.optional().describe('tran: when to stop, e.g. "10m".'),
        tstart: Value.optional(),
        tmax: Value.optional(),
        sweep: z.enum(['dec', 'oct', 'lin']).optional().describe('ac: how the points are spread.'),
        points: z.number().int().min(1).max(100_000).optional().describe('ac: points per decade, octave or in all.'),
        fstart: Value.optional(),
        fstop: Value.optional(),
        source: z.string().min(1).max(200).optional().describe('dc: the source to sweep, by its designator.'),
        start: Value.optional(),
        stop: Value.optional(),
        step: Value.optional(),
      })
      .strict(),
    probes: z.array(z.object({ v: z.string().min(1).max(200).optional(), i: z.string().min(1).max(200).optional() }).strict()).max(64).optional().describe('What to measure: { v: "<net>" } for a voltage, { i: "<source>" } for a current.'),
    maxPoints: z.number().int().min(1).optional(),
    temperature: Value.optional(),
  })
  .strict();

const circuit = tool({
  name: 'design_circuit',
  category: 'circuit',
  title: 'Circuits in a design',
  description:
    'Circuits inside a design, and the parts library, by `action`:\n' +
    '- find_parts: search the parts library of an `organization` (System, Yours and Imported), with `query` and ' +
    'the filters below. Each hit has its `id`.\n' +
    '- get_part: one part whole: symbol, pins, footprint references, fields, model status and licence.\n' +
    '- inspect: the circuits on a line of a `file`; with `circuit` and `reference` (e.g. "U1") or `item` (a node ' +
    'id), one part or item in detail. There are no nets yet, so nothing here says what a pin connects to.\n' +
    '- check: runs the electrical checks on a `circuit` and answers their findings.\n' +
    '- simulate: runs a `simulation` of a `circuit` (an analysis, and what to measure). Answers a run `id`, or the ' +
    'result itself when the same run is cached.\n' +
    '- read_result: a simulation run’s state and, once done, its result, by `run`.\n' +
    'Checks and simulations run on the server and may be switched off there; a refusal says so.',
  inputSchema: z
    .object({
      action: z.enum(['find_parts', 'get_part', 'inspect', 'check', 'simulate', 'read_result']),
      organization: Organization.optional(),
      part: PartId.optional(),
      query: z.string().max(200).optional().describe('find_parts: words to find, in any order. Browses by name when absent.'),
      scope: z.enum(['all', 'system', 'yours', 'imported']).optional().describe('find_parts: which library. All when absent.'),
      source: z.enum(['kicad', 'sparkfun', 'digikey']).optional().describe('find_parts: where the part came from.'),
      source_library: z.string().min(1).max(128).optional().describe('find_parts: the source library, exactly.'),
      package: z.string().min(1).max(256).optional().describe('find_parts: the package, exactly: "SOT-223-3".'),
      min_pins: z.number().int().min(0).max(100_000).optional(),
      max_pins: z.number().int().min(0).max(100_000).optional(),
      include_power: z.boolean().optional().describe('find_parts: include power symbols (+3V3, GND). Off when absent.'),
      limit: z.number().int().min(1).max(50).optional().describe('find_parts: hits per page, at most 50.'),
      cursor: z.string().max(400).optional().describe('find_parts: the `next` of the page before.'),
      file: FileId.optional(),
      line: LineId,
      circuit: NodeId.optional().describe('The circuit id, from inspect with only `file`.'),
      reference: Reference.optional().describe('inspect: a reference designator, e.g. "U1". Needs `circuit`.'),
      item: NodeId.optional().describe('inspect: a node id in the circuit. Needs `circuit`.'),
      simulation: Simulation.optional(),
      run: z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/).optional().describe('read_result: the run id simulate answered.'),
    })
    .strict()
    .superRefine((i, issue) => {
      const need = (ok: boolean, message: string) => {
        if (!ok) issue.addIssue({ code: 'custom', message });
      };
      if (i.action === 'find_parts') need(i.organization !== undefined, 'find_parts needs `organization`.');
      if (i.action === 'get_part') need(i.organization !== undefined && i.part !== undefined, 'get_part needs `organization` and `part`.');
      if (i.action === 'inspect') {
        need(i.file !== undefined, 'inspect needs `file`.');
        need(!(i.reference !== undefined && i.item !== undefined), 'Give `reference` or `item`, not both.');
        need(i.circuit !== undefined || (i.reference === undefined && i.item === undefined), '`reference` and `item` need `circuit`: inspect with only `file` first.');
      }
      if (i.action === 'check' || i.action === 'simulate') need(i.file !== undefined && i.circuit !== undefined, `${i.action} needs \`file\` and \`circuit\`.`);
      if (i.action === 'simulate') need(i.simulation !== undefined, 'simulate needs a `simulation`.');
      if (i.action === 'read_result') need(i.run !== undefined, 'read_result needs `run`.');
    }),
  async execute(input, ctx) {
    switch (input.action) {
      case 'find_parts':
        return findParts.execute(subInput({ ...input, organization: input.organization as string }), ctx);
      case 'get_part':
        return getPart.execute(subInput({ organization: input.organization as string, part: input.part as string }), ctx);
      case 'inspect':
        return inspect.execute(subInput({ file: input.file as string, line: input.line, circuit: input.circuit, reference: input.reference, item: input.item }), ctx);
      case 'check': {
        const line = await lineOf(ctx, input.file as string, input.line);
        return ctx.client.post(`/design/files/${enc(input.file as string)}/lines/${enc(line)}/circuits/${enc(input.circuit as string)}/check`, Obj, { body: {} });
      }
      case 'simulate': {
        const line = await lineOf(ctx, input.file as string, input.line);
        return ctx.client.post(`/design/files/${enc(input.file as string)}/lines/${enc(line)}/circuits/${enc(input.circuit as string)}/simulate`, Obj, { body: input.simulation });
      }
      case 'read_result':
        return ctx.client.get(`/design/simulations/${enc(input.run as string)}`, Obj);
    }
  },
});

/// One tool, `design_circuit`, with an action (plan 92e5fbac, tool 6): it took
/// in circuit_find_parts, circuit_get_part and circuit_inspect.
/// Their definitions above stay as the actions' handlers; only `design_circuit`
/// is listed. It is listed only where the Circuits switch is on (the hosts'
/// listing reads it; see `circuitsOn`).
export const CIRCUIT_TOOLS: readonly DesignTool[] = [circuit];
