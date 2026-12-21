/// The query language, as an MCP resource.
///
/// Kept here rather than fetched from the server so it is available even when a
/// Concept has not been resolved, and so it cannot go missing at the moment an
/// agent most needs it.
///
/// The operator list is mirrored from `OPERATORS` in the server's query parser. An operator
/// invented here would parse as a bare term and silently return the wrong
/// documents rather than erroring, which is why it is copied rather than guessed.
export const SEARCH_SYNTAX = `# Takeida search syntax

## Terms

| Form | Meaning |
|---|---|
| \`alpha beta\` | Both terms (implicit AND) |
| \`alpha OR beta\` | Either term |
| \`"exact phrase"\` | Phrase match |
| \`-alpha\` | Exclude |
| \`-(alpha beta)\` | Exclude the combination |
| \`(a OR b) c\` | Grouping |
| \`/regex/\` | JavaScript-flavoured regular expression |

## Operators

| Operator | Matches | Example |
|---|---|---|
| \`file:\` | Text in the filename | \`file:2026-08\` |
| \`path:\` | Text in the full path | \`path:"Research/ML"\` |
| \`content:\` | Text in the body | \`content:"gradient descent"\` |
| \`tag:\` | A tag, including nested children | \`tag:#architecture\` |
| \`line:\` | Terms on the same line | \`line:(mix flour)\` |
| \`block:\` | Terms in the same block | \`block:(dog cat)\` |
| \`section:\` | Terms under the same heading | \`section:(api auth)\` |
| \`task:\` | Terms inside a task item | \`task:review\` |
| \`task-todo:\` | Inside an incomplete task | \`task-todo:review\` |
| \`task-done:\` | Inside a completed task | \`task-done:review\` |
| \`match-case:\` | Case-sensitive | \`match-case:API\` |
| \`ignore-case:\` | Case-insensitive | \`ignore-case:api\` |

\`tag:inbox\` matches \`#inbox\` **and** \`#inbox/to-read\`.

## Properties

| Form | Meaning |
|---|---|
| \`[status]\` | The property exists |
| \`[status:draft]\` | Equals a value |
| \`[status:null]\` | Exists but is empty |
| \`[priority:<3]\` | Numeric comparison (\`<\` \`>\` \`<=\` \`>=\`) |
| \`[status:draft OR review]\` | Sub-query in the value position |

## Takeida extensions

| Operator | Meaning | Example |
|---|---|---|
| \`draft:\` | Restrict to one Draft | \`draft:agent/api-docs\` |
| \`status:\` | Approval status | \`status:approved\` |
| \`author:\` | Last modified by | \`author:research-agent-03\` |
| \`pp:\` | Documents touched by a Proposal | \`pp:44\` |
| \`stack:\` | Documents touched by a stack | \`stack:7\` |
| \`modified:\` | Date range | \`modified:>2026-07-01\` |
| \`created:\` | Date range | \`created:2026-08\` |

## Worked examples

\`\`\`
status:approved tag:#architecture -[deprecated]
    Approved architecture notes that are not marked deprecated.

path:"Research/" [reviewed_by:null] modified:>2026-06-01
    Recently changed research notes nobody has reviewed.

task-todo:migration section:(database schema)
    Open tasks about migration, in sections about database schemas.

/\\bRFC-\\d{4}\\b/ status:approved
    Approved documents citing an RFC number.
\`\`\`

## When a query returns nothing

Call \`takeida_explain_query\` before guessing. It shows how the query parsed and,
on a syntax error, points at the exact character.

Common causes:
- Searching the trunk when the content is on a Draft — add \`draft:\`
- A property name that does not exist — check \`takeida_list_properties\`
- A tag with different casing or nesting — check \`takeida_list_tags\`
- Over-narrow phrase matching — try \`mode: "semantic"\` instead
`;
