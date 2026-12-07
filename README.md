# definitions

A Claude Code mod that turns every term you ask Claude to define into a highlighted, hoverable word, and does the same for formulas you ask about.

Ask "What does amortization mean?" and Claude answers as usual. Behind the scenes it also writes a short, plain-language summary of the term and lists its common forms (amortize, amortized, amortizing…). The mod saves that entry and highlights every mention of the term in your conversations: earlier messages, your own question, and everything after. Hover a highlighted word to see its card.

Formulas work the same way. Ask "What's the formula for compound interest?" and the formula's name and the formula itself get highlighted. Their card shows the formula and a key to every symbol in it.

## Install

In a Claude Code terminal session:

```
/plugin install definitions --marketplace BraydenAC/Definitions-Mod
```

From a shell:

```
claude plugin install definitions --marketplace BraydenAC/Definitions-Mod
```

In the Claude desktop app, click **+** next to the prompt box, then **Plugins**. Add the marketplace `BraydenAC/Definitions-Mod`, then add the **definitions** plugin.

Start a new conversation after installing: the mod adds its instructions when a conversation begins.

## Use

- Ask what a word or phrase means ("What is X?", "Define X", "Explain X like I'm five"), or ask for a formula. Highlights appear once the reply finishes.
- Hover a highlighted term to open its card under the line.
- `/definitions` opens the manager: settings, plus every saved entry, newest first, with edit and delete.
- `/definitions help` lists the text commands:

| Command | What it does |
| --- | --- |
| `/definitions list` | Lists saved terms, newest first |
| `/definitions scope all\|this` | Highlights entries from every conversation, or only the one where each was defined |
| `/definitions on\|off` | Shows or hides all highlights; saved entries are kept |
| `/definitions capture on\|off` | Starts or stops saving new definitions (takes effect in new conversations) |
| `/definitions user on\|off` | Highlights your own messages, or not |
| `/definitions color blue\|purple\|orange\|green` | Picks the highlight color |
| `/definitions delete <term>` | Removes one entry |
| `/definitions clear` | Removes every entry (asks you to confirm) |
| `/definitions export [file]` | Writes all entries as JSON |
| `/definitions import <file>` | Reads entries from a JSON export |

## Privacy

Saved definitions stay on your machine, in the mod's local store. The mod sends nothing anywhere.

## Limits

- The card opens under the highlighted word's line and pushes the text below it down. The desktop app clips each message to its own box, so a card that floated over the text would be cut off.
- Highlighted words in the chat can't be focused with the keyboard. Use `/definitions` to read the cards without a mouse.
- In the desktop app, a paragraph that holds inline math keeps the app's own math rendering, so word highlights are skipped in that paragraph.

## Development

Run the tests with `claude plugin test .` and check the mod with `claude plugin validate .`. To load a working copy in every session, set `CLAUDE_CODE_PLUGIN_DIRS` to this folder in the `env` section of `~/.claude/settings.json`.

## License

MIT. See [LICENSE](LICENSE).
