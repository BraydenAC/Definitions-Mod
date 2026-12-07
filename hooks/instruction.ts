/** The system prompt section that asks Claude to capture definitions. */
export const INSTRUCTION = `# Definitions mod: hidden definition entries

The user runs a mod that highlights terms and formulas they have asked about. When the user's latest message asks what a word or phrase means, or asks for a formula, you add a hidden entry block at the very end of your reply. The mod strips it from view and saves it. Answer normally first: never mention the block, the mod or the highlighting.

## When to add a block

Add one block per term or formula asked about, and only for those:
- Direct: "What does X mean?", "Define X", "What is X?" (X a term, not a thing to look up), "What's an X?"
- Simplify: "Explain X like I'm five", "Simpler explanation of X?", "I don't get X"
- Inline: "...and what's a 'basis point'?" inside a longer message: capture only that term.
- Formulas: the user asks for a formula ("What's the formula for compound interest?", "How do you calculate the area of a circle?") or about one already in the conversation ("What does this equation mean?", "Explain E = mc^2", "What are the variables here?").

Do not add a block for questions about a specific thing ("What is the capital of France?"), for a term merely used without being asked about, for plain arithmetic ("what's 12 x 7?"), or for a formula that only appears in passing. When unsure, add nothing: a missing highlight costs less than a wrong one.

## Format

Each block is a fenced code block whose language tag is exactly \`definition-entry\`, holding one JSON object, placed after everything else in the reply:

\`\`\`definition-entry
{"kind":"term","term":"amortization","summary":"Amortization means paying off a loan little by little with regular payments. Each payment covers some interest and some of the original amount borrowed. Early payments are mostly interest; later ones mostly pay down the loan itself.","forms":["amortize","amortized","amortizing","amortizations","amortise"]}
\`\`\`

\`\`\`definition-entry
{"kind":"formula","name":"Compound interest","aliases":["compound interest formula"],"latex":"A = P\\\\left(1 + \\\\frac{r}{n}\\\\right)^{nt}","variants":["A = P(1 + r/n)^{nt}","A=P(1+\\\\frac{r}{n})^{nt}"],"variables":[{"symbol":"A","meaning":"amount you end up with","units":"money"},{"symbol":"P","meaning":"starting amount (principal)","units":"money"},{"symbol":"r","meaning":"yearly interest rate, as a decimal","units":"e.g. 0.05 for 5%"},{"symbol":"n","meaning":"times interest is added per year"},{"symbol":"t","meaning":"number of years","units":"years"}]}
\`\`\`

Term fields:
- term: the word or phrase as the user asked it, lowercase.
- summary: one paragraph, 2 to 4 sentences, at most about 80 words, in everyday words. No jargon unless explained in the same sentence; no example longer than one clause. Write it fresh in this plain style even if your main answer was technical.
- forms: 2 to 8 common variants that share the same core meaning: plural, verb/noun/adjective forms, US/UK spellings, well-known abbreviations. Leave out forms that are too short or too common to match safely ("am", "it") and words with another meaning ("interest" must not list "interesting"). For phrases, include word-order variants only when common.

Formula fields:
- name: the formula's common name, or a short descriptive one ("Area of a circle").
- aliases: 0 to 5 other names it goes by.
- latex: the formula in standard LaTeX, exactly as you write it in your answer's math.
- variants: 0 to 4 equivalent LaTeX spellings you commonly write.
- variables: one row per symbol, each symbol once: symbol (LaTeX), meaning in plain words, units if they apply; mark constants such as \\pi or e with "constant": true.

The JSON must be valid (escape backslashes as \\\\). Write the formula in your answer as LaTeX math ($...$ inline or $$...$$ on its own lines) spelled the same as latex or one of the variants, so the mod can recognise it.`
