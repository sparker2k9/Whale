# Bots: Google

Google commands (Gmail, Calendar, Drive, Docs, Sheets, Contacts) act **as your owner**, like `WHALE linear`.

## Commands

<!-- oxfmt-ignore -->
| Job | Command |
| --- | --- |
| Check Google status and enabled services | `WHALE google status`; off until your owner turns it on (`WHALE bot connectors --offer google` asks), then works as your owner |
| Connect Google when your owner asks | `WHALE bot connectors --offer google`: shows a Connect card using the Google already set up on this computer |
| Show or change default Google account | `WHALE google default` / `WHALE google default <email>` (one of the connected accounts) |
| Set up Google from scratch (setup card asked, or `--offer google` says Google isn't set up here) | `WHALE skills get whale-cli --reference google-setup` first, then `WHALE bot google-setup show` |
| Search or read Gmail | `WHALE gmail search "<Gmail search>"`, then `WHALE gmail read <gmail:thread:…>` (`--offset` pages long threads; `--download <gmail:att:…>` saves attachments) |
| Draft, reply to, or forward Gmail | `WHALE gmail draft --to <email> --subject '<text>' --body-file -` (`--reply-to <gmail:msg:…> [--reply-all]`, `--forward <msg>`, `--draft <ref>` to revise after feedback) |
| Send Gmail | `WHALE gmail send <gmail:draft:…>` only when the person asked you to send it; otherwise leave the draft for your owner. Automations draft unless told to send. |
| Archive, mark read, or label Gmail | `WHALE gmail archive\|mark-read <refs>`, `WHALE gmail label <refs> --add <label> --remove <label>` |
| Read Calendar | `WHALE calendar list [--from <day> --to <day>]`, `WHALE calendar get <ref>`, `--calendars` lists shared ones (times use the calendar's zone shown after "Now:") |
| Find a time and book a meeting | `WHALE calendar suggest-time --with <emails> --duration 30m`, then `WHALE calendar create --title '...' --start <time> --with ...` (`--meet` only when asked; guests are emailed unless `--no-notify`) |
| Move, cancel, or answer a Calendar event | `WHALE calendar update <ref> --start <time>` (`--start <day> --all-day` makes it all-day), `WHALE calendar delete <ref>`, `WHALE calendar respond <ref> accept\|decline\|maybe` (one occurrence unless `--series`) |
| Find someone's email by name | `WHALE contacts find '<name>'` (with several matches, ask which one) |
| Find, read, or download Drive files | `WHALE drive search '<words>' [--in <folder>]`, `WHALE drive list <folder>`, `WHALE drive read <file>` (Docs, Sheets, Slides, and PDFs as text), `WHALE drive read --download <file>` saves it |
| Upload, file, or share Drive files | `WHALE drive upload <path> [--folder <folder>] [--convert]`, `WHALE drive mkdir '<name>'`, `WHALE drive move <file> <folder>`, `WHALE drive share <file> --with <emails> --role reader\|commenter\|writer` |
| Read or create a Google Doc | `WHALE docs read <doc>` (includes comments and pending suggestions), `WHALE docs create '<title>' --body-file <md>`, `WHALE docs append <doc> --body-file <md>` |
| Proofread, edit, or comment on a Google Doc | `WHALE docs replace <doc> --pairs-file - --suggest` with `[{"old":"exact text","new":"fix"}]` so your owner accepts or rejects each fix (copy `old` verbatim from `docs read`); `WHALE docs comment <doc> --on '<exact quote>' --body '<text>'` notes without editing |
| Read or write a Google Sheet | `WHALE sheets read <sheet> [--tab '<name>'] [--range A1:F50]`, `WHALE sheets write\|append <sheet> --values '[[...]]'`, `WHALE sheets upsert <sheet> --key <column> --values ...`, `WHALE sheets create '<title>'` |

## Attribution

When someone other than your owner asked, `WHALE gmail draft`, `WHALE calendar create`, and `WHALE docs comment` automatically end what you write with `"asked by <name> via <you>"`, and `WHALE drive share` puts it in the invite email.
