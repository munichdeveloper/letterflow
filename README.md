# letterflow

App für die B2B-Briefakquise: Kampagnen anlegen, Leads durch die Kette verfolgen und die angebundenen Systeme
(Directus, Pingen, Jev) konfigurieren und testen.

> **Öffentliches Repo.** Hier stehen nur Code und Beispielwerte. Leads, Vorschläge, Briefe, QR-Schlüssel,
> Interessenabwägungen und Secrets gehören nie ins Repo (`.gitignore` sperrt `data/`, `landingpage-qr/`, `*.pdf`, `.env*`).

## Wie die Kette funktioniert

Die Daten liegen im Schema `acq` der Business-OS-Datenbank (Supabase). Jeder Lead hat einen Zustand; ändern
darf ihn nur die Datenbankfunktion `acq.transition`. Sie prüft erlaubte Übergänge, bindet Freigaben an einen
Menschen (`human:<name>`), an die Revision des Seitentextes bzw. den Hash des Brief-PDFs und verlangt vor jeder
Brieffreigabe, dass die neueste Interessenabwägung der Kampagne freigegeben ist (Regel 7, siehe „Interessenabwägung“).

```
discovered → checked → approved → researched → page_ready → page_approved → letter_ready → letter_approved → queued → sent
            (Regeln)   (Mensch)   (Agent)      (Directus)   (Mensch)        (PDF)          (Mensch)          (Jev, Pingen)
```

| Teil | Wo |
| --- | --- |
| Verträge (Lead, Beleg, Seitentext, Brief) | `src/lib/acq/contracts.ts` |
| Feste Regeln (Rechtsform, Personennamen, Preise, Werbewiderspruch) | `src/lib/acq/rules.ts` |
| Ablauf und Freigaben | `src/lib/acq/pipeline.ts` |
| Jev-Prüfung vor dem Versand (personenbezogen?) | `src/lib/acq/privacy.ts` |
| Datenbankzugriff | `src/lib/acq/store.ts` |
| Systeme, Einstellungen, Verbindungstests | `src/lib/integrations.ts` |
| Brief-PDF bauen (pdfkit, QR-Code) | `src/lib/chain/letter-pdf.ts` |
| Brief-PDFs speichern und lesen (`acq.letter_pdfs`) | `src/lib/server/letter-pdfs.ts` |
| Interessenabwägung prüfen, speichern, freigeben (`acq.interest_balancings`) | `src/lib/interest-balancing.ts`, `src/lib/server/interest-balancings.ts` |
| Schema `acq` (Kern) | business-os `supabase/migrations/20261120110000_acq_pipeline_core.sql` |
| Schema-Erweiterungen von letterflow | `supabase/migrations/` |

Der Kern stammt aus dsb-new#88. Seitenaufbau (Directus), Brief-PDF und Versand (Pingen-Outbox) laufen jetzt
hier (siehe „Kette“).

## Kette

`src/lib/server/chain.ts` setzt `ChainDeps` aus `src/lib/acq/pipeline.ts` mit den Modulen dieses Repos um:
Seiten in Directus (`setupPages`), Brief-PDF mit QR-Code zur Brief-URL (`briefUrls`, `buildLetterPdf`,
gespeichert in `acq.letter_pdfs`), Jev-Prüfung und Upload in die Outbox bzw. zu Pingen. Pingen läuft nur auf
Staging (Umgebung `sandbox` der Outbox); ein Upload nach `production` ist in keinem Code-Pfad vorgesehen.

Pingen bekommt jeden Brief als Entwurf (`auto_send: false`), die Outbox-Zeile steht dann auf `created`, der Lead auf
`queued`. Abgeschickt wird nur in der App: Unter **Testbriefe abschicken (Pingen Staging)** auf der Kampagnenseite schickt
ein angemeldeter Mensch die Entwürfe an den (simulierten) Versand von Pingen Staging (`submitted`). Die Kette, das
MCP-Endpoint und die Befehlszeile schicken nie selbst ab. Der nächste Lauf der Kette gleicht abgeschickte Briefe ab und
setzt Brief und Lead auf `sent`, sobald Pingen das meldet. Während des Abschickens ist die Kampagne gesperrt (dieselbe
Markierung in `acq.chain_runs` wie ein Lauf der Kette), ein zweiter Klick bekommt nur eine Meldung. Vor jedem Brief fragt
die App Pingen nach dem Status: Ist er dort schon abgeschickt (etwa weil danach das Speichern scheiterte), wird nur
`submitted` nachgetragen und nicht erneut abgeschickt.

In der App startet **Kette anstoßen** auf der Kampagnenseite einen Lauf und zeigt danach seine Log-Zeilen.
Pro Kampagne läuft höchstens ein Lauf gleichzeitig (Lauf-Markierung in `acq.chain_runs`, ohne offene Transaktion). Dasselbe auf der Befehlszeile:

```
npm run acq -- import-leads <datei>       # Leads des Agenten (JSON) einlesen und prüfen
npm run acq -- import-proposals <datei>   # Seitenbeschreibungen des Agenten (JSON) einlesen
npm run acq -- run <kampagne>             # Kette bis zur nächsten Freigabe vorantreiben
npm run acq -- status <kampagne>          # Zustand aller Leads (acq.lead_overview)
```

Freigaben gibt es auf der Befehlszeile bewusst nicht: Die gibt nur ein Mensch in der App.

Testkampagnen legen Seiten in derselben Directus-Collection unter `<slug>-test` mit `environment = test` an;
die Brief-URL verwendet ebenfalls diesen Slug. Echtkampagnen behalten `<slug>` und setzen bei neuen Seiten
`environment = production`. Lead und Vorschlag behalten in beiden Fällen ihren ursprünglichen Slug.
Directus-Slugs dürfen einschließlich der Test-Endung höchstens 60 Zeichen lang sein; `import-proposals` prüft das.
Das optionale Feld `landingpages.environment` (Text/Auswahl `test`/`production`, ohne Standardwert) muss ein Mensch
in Directus anlegen und dem App-Token Lese- und Schreibrecht darauf geben. Eine Ablehnung meldet die Kette am betroffenen Lead.

Ein Slug in Directus gehört zu genau einer Kampagne und Umgebung. Gehört eine vorhandene Seite zu einer anderen Kampagne,
bleiben ihre Texte und Schlüssel unverändert; nur der betroffene Lead wird mit Slug und fremdem Kampagnenschlüssel
als `failed` markiert. Die übrigen Leads laufen weiter. Für diesen Lead einen neuen Vorschlag mit anderem Slug
(etwa `beispiel-neu` statt `beispiel`) über `import-proposals` einlesen und die Kette erneut starten.
Eine andere Umgebung führt ebenfalls nur beim betroffenen Lead zum Abbruch; Altseiten ohne `environment` gelten als `production`.
Seiten der eigenen Kampagne und Umgebung behalten beim Aktualisieren ihren Status, ihre Umgebung und ihre Schlüssel;
gedruckte QR-Codes bleiben gültig.

Leads und Seitentexte liefert ein Agent mit dem Skill `.claude/skills/b2b-postal-acquisition` (Recherche,
Belege, Dateiformate). Seine Dateien liegen unter `data/<kampagne>/` und werden nie committet.

Umgebungsvariablen (App und Befehlszeile):

- `ACQ_DATABASE_URL` (und bei Bedarf `ACQ_DATABASE_CA_CERT`): Business-OS-Datenbank, Rolle `bos_automation`.
- `DIRECTUS_SETUP_TOKEN`: Seiten und Schlüssel anlegen, Brief-URLs lesen.
- `PINGEN_CLIENT_ID`, `PINGEN_CLIENT_SECRET`: Pingen Staging.
- `TYPESAFE_API_KEY`: Jev-Prüfung vor dem Upload.

Die übrigen Einstellungen (Directus-URL, Collection, Website-URL, Pingen-Organisation, Jev-Modell und Grenze
`privacyMax`) kommen aus `acq.integrations` (**Systeme** in der App).

## Einrichten

1. Migrationen aus `supabase/migrations/` einspielen: `ACQ_MIGRATION_DATABASE_URL=… node --experimental-strip-types
   scripts/migrate.ts` (Produktion macht das der Deploy, siehe „Migrationen“).
2. `.env.example` nach `.env.local` kopieren und ausfüllen. Passwort-Hash je Person: `npm run user:hash -- <name>`.
3. `npm install`, dann `npm run dev`.

Prüfen: `npm test`, `npm run typecheck`, `npm run build`. Die Datenbank-Tests (`tests/interest-balancing-db.test.ts`)
starten ein Wegwerf-Postgres über `initdb`/`pg_ctl` (oder nutzen `ACQ_TEST_DATABASE_URL`) und laufen gegen ein
Testgerüst des Kerns; ohne Postgres werden sie übersprungen.

## Interessenabwägung

Auf **Bearbeiten** einer Kampagne lädt man die Abwägung (Art. 6 Abs. 1 lit. f DSGVO) als `.md` oder PDF hoch, höchstens
2 MB. Jede Datei wird eine neue Version in `acq.interest_balancings`; gespeicherte Dateien ändern sich nie. **Abwägung
freigeben** ruft `acq.approve_interest_balancing` mit dem angemeldeten Menschen auf; die Datenbank nimmt nur `human:<name>`,
den angezeigten SHA-256 und die neueste Version an. Eine Brieffreigabe geht nur, solange die neueste Version freigegeben
ist; das Ereignis hält `id`, `version` und `sha256` der Abwägung fest. Das alte Freitextfeld `interest_balancing_ref` zählt
nicht mehr und wird in der App nicht mehr bearbeitet.

## Angebundene Systeme

Unter **Systeme** stehen die Einstellungen ohne Geheimnisse (Tabelle `acq.integrations`, die Datenbank lehnt
Felder wie `token` oder `secret` ab). Tokens und Schlüssel kommen ausschließlich als Umgebungsvariablen.
Jeder Test liest nur, legt nichts an und versendet nichts.

- **Directus:** URL und Collection der Landingpages; `DIRECTUS_SETUP_TOKEN`.
- **Pingen:** Umgebung und Organisations-ID; `PINGEN_CLIENT_ID`, `PINGEN_CLIENT_SECRET`. Produktion lässt sich
  erst wählen, wenn das Datum des unterschriebenen AV-Vertrags eingetragen ist (auch per Check in der Datenbank).
  Der Versandcode bleibt zusätzlich auf Staging gesperrt, bis der echte Versand freigegeben ist.
- **Jev (TypeSafe System One):** Modell und Grenze für „personenbezogen“ (Standard 0,3); `TYPESAFE_API_KEY`.

## Login

Login je Person, weil jede Freigabe einem Menschen zugeordnet wird. Nutzer stehen in `LETTERFLOW_USERS`
(`name:scrypt:<salt>:<hash>`, mehrere mit Komma), die Sitzung ist ein signiertes Cookie (`LETTERFLOW_SESSION_SECRET`).

Nutzer und Secret gelten je Deployment: Test bekommt eigene Passwörter und ein eigenes Secret, ein Cookie der
Produktion gilt in Test nicht.

**Test oder Produktion** ergibt sich aus der Konfiguration selbst (`src/lib/config-env.ts`), nicht aus einer eigenen
Variable: Jeder Zugang zu einem System mit Test- und Echtbetrieb trägt sein Kennzeichen vor dem Wert, `test:` oder `prod:`
(`ACQ_DATABASE_URL`, `ACQ_MIGRATION_DATABASE_URL`, `PINGEN_CLIENT_ID`, `PINGEN_CLIENT_SECRET`).
Das Kennzeichen wandert mit dem Wert; vor der Verwendung wird es entfernt. Neutral bleiben `DIRECTUS_SETUP_TOKEN` und
`TYPESAFE_API_KEY` (Test nutzt dieselben Directus- und TypeSafe-Instanzen wie Produktion),
`LETTERFLOW_USERS`, `LETTERFLOW_SESSION_SECRET`, `LETTERFLOW_MCP_CLIENTS` und `ACQ_DATABASE_CA_CERT`. Zusätzlich zählt die
Pingen-Einstellung „Produktion“ unter **Systeme** als Produktionswert.

- Nur `test:` oder neutral: gelbes Band „Testumgebung“ auf jeder Seite inklusive Login, Tab-Titel „[Test] letterflow“.
- Mindestens ein `prod:` und kein `test:`: Produktion, kein Band.
- Gemischt, oder ein Zugang ohne Kennzeichen: Login gesperrt. Die Login-Seite nennt die betroffenen Variablen (nie
  Werte), Felder und Button sind deaktiviert, die Login-Aktion lehnt ab und laufende Sitzungen enden.

## MCP-Endpunkt

`/api/mcp` ist ein geschützter MCP-Server (Streamable HTTP, zustandslos, Node-Runtime, offizielles
`@modelcontextprotocol/sdk`). Er bietet fünf Tools (zwei lesend, drei schreibend bzw. startend):

- `letterflow_list_campaigns` – Eingabe `{status?: "active"|"paused"|"closed", limit?: 1–100}`; Ausgabe je Kampagne
  nur `key`, `title`, `offer`, `segment`, `status`, `counts` (kein Brieftext, keine Interessenabwägung).
- `letterflow_get_status` – Eingabe `{campaign: string, domain?: string, limit?: 1–100 (Standard 50)}`; Ausgabe je Lead
  nur `company`, `domain`, `state`, `state_reason`, `latest_revision`, `approved_revision`, `evidence_count`,
  `letter_status`, `updated_at` (bei `domain` zusätzlich `requires_human_approval`). Keine Anschriften, Texte,
  PDF-Hashes oder Schlüssel; unbekannte Kampagne/Domain ergibt eine kontrollierte Fehlermeldung.
- `letterflow_import_leads` – 1–50 recherchierte Leads mit Quellenbelegen importieren (Zustand `checked`, `rejected`
  oder `suppressed`); gibt nichts frei.
- `letterflow_import_proposals` – 1–50 Landingpage-/Briefvorschläge für bereits freigegebene Leads importieren.
- `letterflow_run_pipeline` – Eingabe `{campaign: string}`; startet ausdrücklich die bestehende Kette (`runChain`).
  Antwort nur `{started, status}` (`completed` oder `already_running`); Fehler ohne Details. Die kampagnenbezogene
  Laufsperre bleibt maßgeblich: Bei aktivem Lauf wird kein zweiter gestartet. Das Tool gibt nichts frei, verarbeitet
  nur bereits freigegebene Schritte, behält JEV-Grenze, PDF-Hash-Prüfung und Outbox-Idempotenz bei und sendet nur über
  **Pingen Staging** (kein echter Postversand). Kein Verbinden, Auflisten, Statuslesen oder Importieren startet einen Lauf.

**Ablauf mit den fünf Tools:** Kampagnen (`letterflow_list_campaigns`) → Lead-Import (`letterflow_import_leads`) →
menschliche Freigabe der Leads in der Web-App (`approved`) → Vorschlagsimport (`letterflow_import_proposals`) →
menschliche Seiten- und Brieffreigaben in der Web-App (`page_approved`, `letter_approved`) → expliziter Lauf
(`letterflow_run_pipeline`); Fortschritt jeweils mit `letterflow_get_status`. Freigaben gibt es ausschließlich in der
authentifizierten Web-App, nie per MCP.

Jeder Request braucht `Authorization: Bearer <token>`; Web-Cookies gelten nicht. Ohne gültiges Token oder bei
fehlender bzw. ungültiger Konfiguration antwortet der Endpunkt mit 401 bzw. 503, ohne die Datenbank anzufassen.
Es gibt nur `POST` (kein Server-Stream, keine Sitzungen); Anfragen sind auf 64 KB begrenzt.
Das Audit-Log (`console.info`, JSON) enthält nur Zeit, Client-ID, Tool, Ergebnis und Dauer.

**Secret `LETTERFLOW_MCP_CLIENTS`:** JSON-Objekt `clientId -> token`.

```
LETTERFLOW_MCP_CLIENTS='{"agent-eins":"<token>","agent-zwei":"<token>"}'
```

- Client-ID: `^[a-z][a-z0-9-]{1,30}$`. Token: mindestens 32 zufällige Bytes, z. B. `openssl rand -hex 32`
  (zu kurze oder gleichförmige Token, doppelte Token und kaputtes JSON machen die ganze Konfiguration ungültig;
  der Endpunkt bleibt dann geschlossen).
- **Tokenrotation:** neuen Eintrag mit neuem Token ergänzen, Secret setzen und neu starten, den Client umstellen,
  danach den alten Eintrag entfernen. Jeder Client hat ein eigenes, unabhängig rotierbares Token.

Beispielaufruf mit dem MCP-Client des SDK (Tools entdecken und aufrufen):

```ts
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"

const client = new Client({ name: "beispiel", version: "1.0.0" })
await client.connect(new StreamableHTTPClientTransport(new URL("https://<host>/api/mcp"), {
  requestInit: { headers: { Authorization: `Bearer ${process.env.LETTERFLOW_MCP_TOKEN}` } },
}))
console.log((await client.listTools()).tools.map((t) => t.name))
console.log(await client.callTool({ name: "letterflow_list_campaigns", arguments: { status: "active", limit: 10 } }))
// Nach den menschlichen Freigaben, mit synthetischem Kampagnenschlüssel:
console.log(await client.callTool({ name: "letterflow_run_pipeline", arguments: { campaign: "beispiel-kampagne" } }))
// -> { started: true, status: "completed" } oder { started: false, status: "already_running" }
```

`tests/mcp.test.ts` prüft Handshake, Tool-Aufruf und Authentifizierung mit genau diesem SDK-Client gegen den
Handler. Andere Clients (z. B. ChatGPT) sind nicht getestet. Der Endpunkt gehört hinter HTTPS (Coolify/Proxy).

## Migrationen

Der Deploy spielt neue Dateien aus `supabase/migrations/` selbst ein, bevor die neue App-Version startet: Der einmalige
Compose-Dienst `migrate` (`scripts/migrate.ts`, Logik in `src/lib/migrations/runner.ts`) läuft mit dem Image des
Releases, die App hängt per `depends_on: service_completed_successfully` an ihm.

- Buchführung in `acq.letterflow_migrations` (Dateiname, SHA-256, `applied` oder `baseline`). Die Supabase-Historie teilt
  sich letterflow mit business-os und trägt die Zeitstempel der Handeinspielung, deshalb kein `supabase db push`. Beim
  ersten Lauf werden Dateien, deren Name (ohne Zeitstempel) schon in `supabase_migrations.schema_migrations` steht, nur als
  `baseline` vermerkt.
- Jede Datei läuft mit ihrem Vermerk in einer Transaktion (`lock_timeout` 15 s), unter einem Advisory Lock. Schlägt
  eine fehl, bleibt die Datenbank auf dem Stand davor, die neue App startet nicht, der Deploy scheitert und startet das
  vorige Release (`deploy.rollback`). Migrationen werden nicht zurückgedreht: Sie müssen zur vorigen App-Version passen
  (erst erweitern, später aufräumen).
- Eine schon eingespielte Datei nicht mehr ändern, sondern eine neue anlegen; Änderungen meldet der Lauf als Warnung.
- Zugang: `ACQ_MIGRATION_DATABASE_URL` (Rolle mit DDL-Rechten auf `acq`, Supabase Session Pooler, Port 5432) als
  Secret der GitHub-Umgebung `production`, über `deploy.secrets` in `.sf-deploy.env` des Releases. Beide Dienste laden
  die Umgebungsdateien wie unter „Betrieb“ beschrieben. `migrate` verwendet diesen Zugang für Migrationen; die App
  nutzt weiterhin `ACQ_DATABASE_URL` mit `bos_automation`. Fehlt der Migrationszugang, startet die neue Version nicht.
- `tests/migrate-db.test.ts` prüft den Runner gegen das Testgerüst des Kerns (in der CI Pflicht).

## Betrieb

Container (`Dockerfile`), z. B. über Coolify. Die App braucht ausgehend: Supabase, Directus, Pingen, api.typesafe.ai.

Die Host-`.env` unter `/docker/letterflow/.env` bleibt die Grundlage. Die Compose-Dienste `app` und `migrate` laden
zuerst `.env`, danach `.sf-deploy.env` (beide mit `required: false`). Der Factory-Deploy schreibt `.sf-deploy.env`
aus `deploy.secrets` in jedes Release. Dort gesetzte Werte haben für die Dienste Vorrang vor denen der Host-`.env`;
nicht enthaltene Variablen behalten ihren Wert aus `.env`. Ausnahme: `ACQ_MIGRATION_DATABASE_URL` setzt `compose.yaml`
für `app` leer, den DDL-Zugang sieht nur `migrate`. Die Host-`.env` selbst bleibt unverändert und wird beim
Deploy nie überschrieben.

Bevor ein Secret in `deploy.secrets` eingetragen wird, muss es in der GitHub-Umgebung `production` mit einem
nicht leeren Wert gesetzt sein. Ein leerer Wert in `.sf-deploy.env` überschreibt sonst den wirksamen Wert aus
`.env` mit leer; es gibt dann keinen Rückfall auf den Host-Wert.

**Testumgebung (Coolify):** Dieselbe App aus `main` (Dockerfile-Build), alle Zugänge mit `test:` gekennzeichnet, eigenen
Nutzern, eigenem Session-Secret und eigener Pingen-Instanz; Directus und TypeSafe teilt sie mit Produktion. Sie hat ein eigenes Postgres statt der Business-OS-Datenbank:
Rollen und ein Mindestgerüst von `core` werden einmalig angelegt, darauf die acq-Migrationen aus business-os, danach die
Migrationen dieses Repos über `scripts/migrate.ts` (als Post-Deployment-Befehl). Die Datenbank läuft mit TLS; ihr
CA-Zertifikat steht in `ACQ_DATABASE_CA_CERT`.
