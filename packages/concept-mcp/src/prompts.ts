import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Principal } from './schemas/identity.js';

/// Two prompts, both about doing the workflow correctly rather than about
/// generating content.
///
/// **Neither teaches Markdown or writing.** A model already writes; what it does
/// badly unaided is looking before it writes, and sizing a change so a reviewer
/// can actually review it. Those are the two failures these address.
export function registerPrompts(server: McpServer, principal: Principal): void {
  const canWrite = principal.permissions.includes('document:write');
  if (!canWrite) return;

  server.registerPrompt(
    'propose_change',
    {
      title: 'Propose a change',
      description: 'Walk through Draft → write → Proposal for a change to a few documents.',
      argsSchema: {
        intent: z.string().describe('What you want to change, in one sentence.'),
        concept: z.string().optional(),
      },
    },
    ({ intent, concept }) => ({
      messages: [
        {
          role: 'user' as const,
          content: {
            type: 'text' as const,
            text: [
              `Goal: ${intent}`,
              concept ? `Concept: ${concept}` : '',
              '',
              'Follow this sequence. Do not skip the first step.',
              '',
              '1. takeida_search_concept — find out what already exists. Writing a document',
              '   that duplicates one already in the knowledge base is the most common way',
              '   an agent makes a knowledge base worse.',
              '',
              '2. takeida_get_document on anything relevant. For a long one, call',
              '   takeida_get_document_map first to get the headings',
              '   without the body. Read the provenance: do not build on "unapproved"',
              '   content as though it were settled.',
              '',
              '3. takeida_get_backlinks on anything you plan to rename, move or delete, so',
              '   you know what depends on it before you break it.',
              '',
              '4. takeida_create_draft, named <namespace>/<short-description>.',
              '',
              '5. Write. Prefer takeida_patch_document over takeida_write_document when the',
              '   document already exists — a small diff gets reviewed properly; a',
              '   wholesale replacement gets skimmed.',
              '',
              '6. takeida_get_draft_diff, and read it. This is your last chance to catch',
              '   something you changed without meaning to.',
              '',
              '7. takeida_open_proposal. In the description say what changed, why, and what',
              '   you were unsure about. The reviewer cannot see your reasoning and is',
              '   deciding whether to make your assertions canon.',
              '',
              'If this turns out to touch more than about ten documents, stop and use the',
              'plan_large_change prompt instead.',
            ]
              .filter(Boolean)
              .join('\n'),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    'plan_large_change',
    {
      title: 'Plan a large change',
      description: 'Split a change too big for one review into separately reviewable Proposals.',
      argsSchema: {
        intent: z.string().describe('The overall change, in one or two sentences.'),
        concept: z.string().optional(),
      },
    },
    ({ intent, concept }) => ({
      messages: [
        {
          role: 'user' as const,
          content: {
            type: 'text' as const,
            text: [
              `Goal: ${intent}`,
              concept ? `Concept: ${concept}` : '',
              '',
              'This change is large enough that one Proposal would not really be reviewed.',
              'A four-hundred-document diff gets skimmed and approved, and whatever is',
              'wrong in it enters the knowledge base unchallenged. Split it.',
              '',
              'First survey: takeida_search_concept and takeida_list_documents, to see what',
              'exists and what the naming and tagging conventions already are. Reuse them',
              'rather than introducing your own.',
              '',
              'Then decompose. Good boundaries, in dependency order:',
              '',
              '  1. Definitions and vocabulary — the terms everything else will use',
              '  2. Structure — the documents and folders that will hold the content',
              '  3. Content — the substance, written into that structure',
              '  4. Cross-links and index — wiring it into the existing graph',
              '',
              'Test each piece against this: could a reviewer approve it without having',
              'read the ones after it? If not, the boundary is in the wrong place. A piece',
              'that only makes sense alongside the next one should be folded into it.',
              '',
              'Aim for three to five Proposals. Each gets its own Draft via',
              'takeida_create_draft, and each is opened only once the one before it has',
              'merged — otherwise the second is written against a base that is about to',
              'change, and you will spend the time you saved resolving conflicts.',
              '',
              'Between them, run takeida_update_draft_from_base so each Proposal is reviewed',
              'against what is actually on the trunk.',
            ]
              .filter(Boolean)
              .join('\n'),
          },
        },
      ],
    }),
  );
}
