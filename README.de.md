# Silk Reader

**Raus aus der Filterblase. Lesen wie auf Seide.**

[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [Español](README.es.md) · [العربية](README.ar.md) · [Português](README.pt.md) · [हिन्दी](README.hi.md) · [Bahasa Indonesia](README.id.md) · [Tiếng Việt](README.vi.md) · [ไทย](README.th.md) · [한국어](README.ko.md) · [Türkçe](README.tr.md) · [فارسی](README.fa.md) · [Français](README.fr.md) · **[Deutsch](README.de.md)**

Silk Reader ist eine Lese-App, die du selbst hostest. Abonniere Accounts auf X, YouTube-Kanäle und Podcasts auf Xiaoyuzhou. Silk prüft regelmäßig, ob es Neues gibt.

https://github.com/user-attachments/assets/b0d1e97e-9509-4661-8b03-1f695f581b32

[▶ Demo auf Englisch ansehen · 2 Min.](assets/demo.en.mp4)

- **Lies die besten Beiträge zuerst.** Filtere die ungelesenen Beiträge der letzten 24 Stunden nach Bewertungen von 6 bis 10 Punkten und sortiere sie absteigend. Beim Scrollen markiert Silk Beiträge automatisch als gelesen, damit du sie nicht doppelt liest.
- **Wähle nach Kategorie.** Auf dem Weg zur Arbeit findest du unter „KI“ aktuelle Meldungen auf X. Beim Training wechselst du zu „Finanzen“ und schaust dir lange YouTube-Videos an.
- **Verfolge Diskussionen.** Unter „Zitate“ liest du den ursprünglichen Beitrag und die Antworten zusammen. Lass fremdsprachige Texte direkt im Beitrag übersetzen und stell der KI deine Fragen.
- **Merke dir Inhalte.** Speichere Videos unter „Später lesen“, wenn du gerade keine Zeit hast. Gespeicherte Artikel findest du in deinen Lesezeichen per Stichwort wieder.

**Für die Oberfläche und die Übersetzung stehen jeweils 15 Sprachen zur Auswahl.** Du kannst beide unabhängig voneinander einstellen. Beim ersten Start übernimmt Silk die Browsersprache, sofern sie unterstützt wird. Andernfalls verwendet Silk Englisch. Später kannst du die Sprachen unter „Einstellungen → System“ ändern.

<details>
<summary>Alle unterstützten Sprachen anzeigen</summary>

Vereinfachtes Chinesisch, Englisch, Japanisch, Koreanisch, Französisch, Deutsch, Spanisch, Portugiesisch, Arabisch, Persisch, Türkisch, Hindi, Indonesisch, Vietnamesisch und Thailändisch.

</details>

![Desktop-Timeline mit Filtern für Lesestatus, Bewertung und Datum sowie Kategorien auf der linken Seite](assets/desktop.en.png)

<details>
<summary>Mobile Timeline ansehen (beide Screenshots zeigen Beispieldaten)</summary>

<img src="assets/mobile.en.png" width="340" alt="Einspaltige Timeline mit Kategoriefilter auf dem Smartphone">

</details>

## Architektur

![Die einzelnen Collectors für X, YouTube und Xiaoyuzhou senden neue Inhalte an Silk Server. Im Browser erscheinen sie in einer gemeinsamen Timeline. Server und Collectors können auf demselben Gerät oder auf verschiedenen Geräten an unterschiedlichen Standorten laufen.](assets/architecture.svg)

Jeder Collector ruft die Aktualisierungen seiner Plattform ab. Der Server speichert Beiträge und Lesestatus in SQLite. Für Kategorisierung, Bewertung, Übersetzung und Fragen kannst du jeweils ein eigenes Modell auswählen. Bei der Audio- und Videowiedergabe greift der Browser auf den jeweiligen Mediendienst zu.

## Installation

Starte zuerst **Silk Server**. Erstelle anschließend im Browser eine Instanz und lade ihre Konfiguration herunter. Starte mit dieser Datei den **Collector**. Eine Plattform reicht zum Einstieg.

![Verbinde nach dem Serverstart ein Modell, bestätige die Kategorien und füge eine Instanz hinzu. Starte den Collector auf demselben oder einem anderen Gerät. Sobald er online ist, füge Abos hinzu und starte den ersten Abruf.](assets/install.svg)

Du brauchst Node.js 24 und eine POSIX-Shell. Du kannst ein ChatGPT-Abo oder die offizielle API von OpenAI oder DeepSeek nutzen. Für Plattformen und Modelle können Kosten anfallen. Lies vor der Installation den Abschnitt „Daten und Datenschutz“ und die [Datenschutzhinweise](PRIVACY.md).

<details>
<summary>Installationsauftrag für deinen Programmierassistenten kopieren</summary>

> Lade das offizielle Silk-Reader-Paket von der Releases-Seite unter https://github.com/guanyum/silkreader herunter und prüfe die SHA-256-Prüfsumme. Falls es noch keine offizielle Version gibt, halte an und informiere mich. Behalte vorhandene Daten bei und starte den Server nur lokal. Gib mir die Adresse für die Ersteinrichtung. Warte, bis ich das Modell geprüft, die Kategorien bestätigt, eine Instanz erstellt und die Konfiguration heruntergeladen habe. Starte den Collector auf dem Gerät meiner Wahl. Hilf mir anschließend, den Verbindungsstatus der Instanz und das Ergebnis des ersten Abrufs zu prüfen. Schlüssel und Autorisierungsdaten gebe ich selbst ein.

</details>

### Zuerst den Server starten

Lade [Silk Reader v0.9.0 · silkreader-0.9.0.tar.gz](https://github.com/guanyum/silkreader/releases/download/v0.9.0/silkreader-0.9.0.tar.gz) herunter und vergleiche die SHA-256-Prüfsumme der Datei mit der Angabe auf der [Release-Seite](https://github.com/guanyum/silkreader/releases). Das Paket enthält alle drei Collectors und ihre Laufzeitabhängigkeiten.

Führe im Download-Ordner die folgenden Befehle aus.

```sh
tar -xzf silkreader-0.9.0.tar.gz
cd silkreader-0.9.0
./start.sh
```

Lass das Terminal geöffnet und rufe die dort angezeigte Adresse im Browser desselben Geräts auf. Die Standardadresse ist `http://127.0.0.1:3000`. Der Einrichtungsassistent verlangt keine Anmeldung. Mach ihn daher nicht direkt aus dem Internet erreichbar.

### Schritt 1 · KI-Modell verbinden

Wähle die Sprache der Oberfläche und die Zielsprache für Übersetzungen getrennt aus. Bei einem ChatGPT-Abo folgst du den Anweisungen zur Autorisierung und fügst die vollständige Rückruf-URL ein. Für die offizielle API von OpenAI oder DeepSeek gibst du den jeweiligen API-Schlüssel ein. Klicke auf „Verbindung prüfen“.

<img src="assets/setup.png" width="350" alt="Im ersten der vier Einrichtungsschritte wählst du die Sprachen und das KI-Modell aus">

### Schritt 2 · Lesekategorien bestätigen

Übernimm die vorgeschlagenen Kategorien oder ändere ihre Namen und Reihenfolge. Du kannst auch Kategorien hinzufügen oder entfernen. Benenne zum Beispiel „Investieren“ in „Finanzen“ um. Klicke auf „Kategorien bestätigen“.

### Schritt 3 · Erste Quelle abonnieren

**Erstelle zuerst eine Instanz.** Klicke auf „Instanz hinzufügen“, wähle die Plattform und den Installationsort aus und gib die Serveradresse ein, die der Collector erreichen kann.

- **A · Auf dem Servergerät.** Verwende die lokale Adresse aus dem Terminal.
- **B · Auf einem anderen Gerät.** Richte über das interne Netz oder ein VPN einen geschützten HTTPS-Zugang zum Server ein. Gib die HTTPS-Adresse ein, die vom Gerät des Collectors aus erreichbar ist. Für X muss die Verbindung auch sichere WebSockets (WSS) unterstützen.

<img src="assets/instance.png" width="350" alt="Beim Hinzufügen einer YouTube-Instanz wählst du das Gerät aus und gibst die Serveradresse ein">

Klicke auf „Instanz erstellen und Konfiguration abrufen“ → „Instanzkonfiguration herunterladen“. Jede Instanz hat ihre eigene Datei. Behalte Serveradresse und Token bei und ergänze die Einstellungen für die gewählte Plattform.

| Plattform | Vor dem Start |
| --- | --- |
| X | Behalte die heruntergeladene Konfiguration. Autorisiere den Zugriff, sobald die Instanz online ist. |
| YouTube | Trage `COLLECTOR_YOUTUBE_API_KEY` ein. Zum Abgleich deiner Konto-Abos brauchst du außerdem eine [Freigabe für den Lesezugriff](YOUTUBE.md). Python 3 hilft bei der Erkennung von Shorts. |
| Xiaoyuzhou | Zum manuellen Hinzufügen von Podcasts ist keine Anmeldung nötig. Für den Abgleich per QR-Code entfernst du das `#` am Anfang der Zeile `COLLECTOR_XYZ_CHROMIUM_PATH` und trägst den Pfad zur ausführbaren Datei von Chrome oder Chromium ein. |

**Starte jetzt den Collector.** Folge je nach Installationsort den Anweisungen unter A oder B. Die Beispiele verwenden YouTube. Ersetze `silk-youtube-api-4.env` durch den Namen deiner heruntergeladenen Datei und wähle den Ordner für deine Plattform.

| Plattform | A · Dateiname auf dem Servergerät | B · Ordner auf dem anderen Gerät |
| --- | --- | --- |
| X | `x-api.env` | `collector-x-api/` |
| YouTube | `youtube-api.env` | `collector-youtube-api/` |
| Xiaoyuzhou | `xyz.env` | `collector-xyz/` |

#### A · Auf dem Servergerät

Das Startskript liest pro Plattform eine lokale Konfigurationsdatei. Öffne ein zweites Terminal und verwende den Dateinamen aus Spalte A. Wenn du beim Serverstart `SILK_DATA_DIR` gesetzt hast, gib auch hier denselben absoluten Pfad an. Bei `EEXIST` bleibt die vorhandene Datei unverändert. Prüfe vor dem Fortfahren, zu welcher Instanz sie gehört.

```sh
data="${SILK_DATA_DIR:-$HOME/.local/share/silkreader}"
node -e '
  const fs = require("node:fs")
  const [source, target] = process.argv.slice(1)
  const config = fs.readFileSync(source)
  fs.mkdirSync(require("node:path").dirname(target), { recursive: true, mode: 0o700 })
  fs.writeFileSync(target, config, { flag: "wx", mode: 0o600 })
' "$HOME/Downloads/silk-youtube-api-4.env" "$data/youtube-api.env"
```

Drücke im Terminal des Servers Strg+C und führe `./start.sh` erneut aus. Lade die Seite des Einrichtungsassistenten neu. Bei einem Konfigurationsfehler zeigt das Skript eine Fehlermeldung an und überspringt nur den betroffenen Collector. Der Server und die übrigen korrekt konfigurierten Collectors starten wie gewohnt. Korrigiere die Konfiguration und wiederhole die Schritte zum Neustart.

Solange das Skript läuft, startet es jeden Collector für YouTube oder Xiaoyuzhou automatisch neu, sobald dieser beendet wird. Bei wiederholten Neustarts verlängert sich die Wartezeit zwischen den Versuchen schrittweise auf höchstens 60 Sekunden. Wenn du das Skript mit Strg+C beendest, bricht es auch ausstehende Neustartversuche ab.

#### B · Auf einem anderen Gerät

Lass den Server auf dem bisherigen Gerät laufen. Installiere auf dem Gerät des Collectors Node.js 24 und entpacke dieselbe Version von Silk Reader. Übertrage die Konfigurationsdatei auf sicherem Weg in den Ordner aus Spalte B und behalte den Dateinamen bei. Wenn du mehrere Instanzen derselben Plattform nutzt, entpacke jede in einen eigenen Ordner, damit ihre Daten getrennt bleiben.

Wechsle auf dem Gerät des Collectors in das entpackte Silk-Reader-Verzeichnis und führe die folgenden Befehle aus.

```sh
cd collector-youtube-api
chmod 600 silk-youtube-api-4.env
node --env-file=silk-youtube-api-4.env service.mjs
```

Lass dieses Terminal geöffnet. Auf dem zweiten Gerät muss nur der gewählte Collector laufen. Ein weiterer Server ist dort nicht nötig.

#### Abos hinzufügen, sobald die Instanz online ist

Kehre im Browser zu Schritt 3 zurück und richte die gewählte Plattform ein.

- **X** · Klicke auf „X-App einrichten“, autorisiere deine eigene X-App über OAuth 2.0 und wähle die Konten, denen du folgst, eine Liste oder einen einzelnen Autor.
- **YouTube** · Füge einen Kanal hinzu und wähle seine Kategorie aus oder nutze die Abos des autorisierten Kontos.
- **Xiaoyuzhou** · Füge einen Podcast direkt hinzu oder scanne den QR-Code, um deine Konto-Abos abzugleichen.

Aktiviere mindestens ein Abo und klicke auf „Datenquellen bestätigen“.

### Schritt 4 · Ersten Abruf starten

Prüfe Modell, Kategorien und Quellen und klicke auf „Ersten Abruf starten“. Sobald mindestens ein Abo erfolgreich geprüft wurde, klicke auf „Silk öffnen“. Das Ergebnis findest du auch dann im „Abrufverlauf“, wenn es keine neuen Inhalte gibt.

<details>
<summary>Optional · Unterwegs mit Cloudflare Tunnel und Zero Trust auf dem Smartphone lesen</summary>

Wenn du nur lokal liest, kannst du diesen Abschnitt überspringen. Beim Fernzugriff **prüft Access deine Identität und Tunnel leitet die Anfragen weiter**. Der Browser verwendet eine öffentliche Domain. Der Server lauscht weiterhin nur auf der lokalen Adresse. Port 3000 muss nicht im Internet erreichbar sein.

1. **Beschränke zuerst den Zugriff.** Erstelle in Cloudflare Zero Trust unter „Access controls → Applications“ eine [selbst gehostete Anwendung](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/). Wähle eine eigene, über Cloudflare verwaltete Subdomain wie `silk.example.com`. Lass den Pfad leer, um die ganze Website zu schützen. Lege eine Allow-Regel an, die nur deine E-Mail-Adresse zulässt. Zur Anmeldung kannst du einen [Einmalcode per E-Mail](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/) verwenden.
2. **Verbinde das Servergerät.** Unter „Networking → Tunnels“ [erstellst du einen Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/). Folge den Anweisungen, um `cloudflared` auf dem Servergerät auszuführen. Leite unter „Routes → Add route → Published application“ dieselbe Domain an `http://127.0.0.1:3000` weiter. Verwende den Port, den das Startskript anzeigt. Aktiviere **Protect with Access** und wähle die Anwendung aus dem vorherigen Schritt.
3. **Prüfe den Zugriff.** Öffne auf dem Smartphone die Startseite und `/api/version` in einem privaten Browserfenster. Beide Adressen müssen eine Anmeldung verlangen oder den Zugriff verweigern. Melde dich mit der zugelassenen E-Mail-Adresse an und prüfe, ob sich die Timeline öffnen lässt. Falls Inhalte ohne Anmeldung sichtbar sind, deaktiviere die Route und prüfe die Access-Regel.

**Die Collectors verwenden weiterhin ihre bisherige Adresse.** Auf demselben Gerät ist das die lokale Adresse, auf anderen Geräten die private HTTPS-Adresse. Das Token der Silk-Instanz ersetzt keine Browseranmeldung. Die Collectors unterstützen keine [Access-Diensttoken](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/). Gib deshalb nicht den gesamten Pfad `/api/*` frei.

</details>

## Daten und Datenschutz

- **Was wird lokal gespeichert?** Auf dem Gerät, auf dem du Silk betreibst, liegen Abos, Beiträge, Medieninformationen, Lesestatus, Lesezeichen, Übersetzungen und Zugangsdaten. Der Browser speichert Filter und Wiedergabeeinstellungen. Gib Schlüssel, Rückruf-URLs zur Autorisierung und die Datenbank nicht weiter.
- **Was ändert sich durch den Fernzugriff?** Bei der beschriebenen Einrichtung verarbeitet Cloudflare die Anmeldeinformationen und die Anfragen, die durch den Tunnel laufen. Bewahre das Tunnel-Token sicher auf.
- **Was ist erlaubt?** Greife nur auf Inhalte zu, für die du eine Berechtigung hast. Beachte Urheberrechte, Zugriffslimits, die [Entwicklerrichtlinien von X](https://docs.x.com/developer-terms/policy) und die [Nutzungsbedingungen von Xiaoyuzhou](https://post.xiaoyuzhoufm.com/podcast-agreement/). Du darfst mit Inhalten von X keine KI-Basismodelle trainieren. Silk nutzt die YouTube-API-Dienste. Mit der Nutzung dieser Funktionen akzeptierst du die [YouTube-Nutzungsbedingungen](https://www.youtube.com/t/terms). Lies die [Datenschutzerklärung von Google](https://policies.google.com/privacy).
- **Wie beende ich den Abruf und lösche meine Daten?** Pausiere den Abruf unter „Einstellungen → Quellen“ und widerrufe die Berechtigungen bei [Google](https://myaccount.google.com/permissions), [X](https://x.com/settings/connected_apps) oder der jeweiligen Plattform. Der Verlauf bleibt erhalten, bis du ihn löschst. Um eine eigene Instanz vollständig zu leeren, beende den Dienst und lösche die zugehörigen Daten, Zugangsdaten, Browserdaten und Sicherungen. Wenn jemand anderes die Instanz betreibt, bitte diese Person in einer privaten Nachricht um Löschung.

Die [MIT-Lizenz](LICENSE) gilt nur für die Software. Siehe auch die [Lizenzhinweise für Drittanbieter](THIRD_PARTY_NOTICES).
