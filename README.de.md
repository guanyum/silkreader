# Silk Reader

[English](README.md) · [简体中文](README.zh-CN.md) · [Français](README.fr.md) · [Español](README.es.md) · [Deutsch](README.de.md)

Silk Reader bündelt Beiträge von X, YouTube und Xiaoyuzhou in einer gemeinsamen Zeitleiste. Filtern Sie nach Kategorie oder Bewertung, lesen Sie Originale und Übersetzungen, sehen Sie Videos an, hören Sie Podcasts und speichern Sie Inhalte für später.

## Vor dem Download

Silk Reader ist eine unabhängige Anwendung für den Betrieb auf eigener Hardware. Die unterstützten Plattformen sind weder am Projekt beteiligt noch empfehlen sie es offiziell. Beachten Sie die geltenden Gesetze und die Vereinbarungen der jeweiligen Plattform. Verwenden Sie nur Konten und Zugangsdaten, für die Sie eine Berechtigung haben, und greifen Sie nur auf zugelassene Inhalte zu. Umgehen Sie weder die Anmeldung noch Bezahlschranken, Abruflimits oder Kontingente. Unterlassen Sie missbräuchliche Massenabrufe, Störungen des Dienstes, die Überwachung von Personen sowie Eingriffe in die Privatsphäre. Kopieren, verbreiten oder verkaufen Sie Inhalte nur mit Genehmigung.

Die MIT-Lizenz gilt für die Software. Sie gewährt keine Rechte an Daten, Inhalten, Marken oder APIs Dritter. Als Betreiber müssen Sie die Berechtigungen und Vorgaben für die Datenverarbeitung prüfen. Mit den YouTube-Funktionen akzeptieren Sie die [YouTube-Nutzungsbedingungen](https://www.youtube.com/t/terms). Lesen Sie vor dem Download die [Hinweise zu Datenschutz, Datenflüssen und Widerruf](PRIVACY.md), die [X-Entwicklervereinbarung](https://docs.x.com/developer-terms/agreement), die [YouTube-Entwicklerrichtlinien](https://developers.google.com/youtube/terms/developer-policies) und die [Nutzungsbedingungen von Xiaoyuzhou](https://post.xiaoyuzhoufm.com/podcast-agreement/).

## Installation

Vergleichen Sie die SHA-256-Prüfsumme der Datei mit der Angabe in den Versionshinweisen. Verwenden Sie bei der ersten Installation ein leeres Datenverzeichnis. Ist das Repository privat, melden Sie sich bei GitHub mit einem berechtigten Konto an.

**[Download von Silk Reader v0.9.0 · silkreader-0.9.0.tar.gz](https://github.com/guanyum/silkreader/releases/download/v0.9.0/silkreader-0.9.0.tar.gz)**

[Installation und Konten](INSTALL.md) · [Updates und Sicherungen](UPGRADE.md) · [Aus dem Quellcode bauen](INSTALL.md#从源码构建) (Anleitungen auf Chinesisch)

![Zweispaltige Zeitleiste auf dem Desktop, nach Kategorie gefiltert](assets/desktop.png)

<details>
<summary>Mobile Ansicht öffnen</summary>

<img src="assets/mobile.png" width="390" alt="Dieselben Beiträge und Übersetzungen auf einem Smartphone">

</details>

Die Konten, Beiträge und Illustrationen in den Abbildungen sind Beispiele.

## Architektur

![Die Collectors senden neue Inhalte von X, YouTube und Xiaoyuzhou an Silk Server. Der Server speichert sie in SQLite, ruft bei Bedarf KI-Modelle auf und zeigt sie im Browser in einer gemeinsamen Zeitleiste an.](assets/architecture.svg)

Die Collectors können auf demselben Rechner wie Silk Server oder auf getrennten Rechnern laufen, auch in unterschiedlichen Regionen.

## Erste Schritte

Sie benötigen Node.js 24 und einen API-Schlüssel von OpenAI oder DeepSeek oder eine ChatGPT-Autorisierung. Wählen Sie mindestens einen Collector aus. Das Paket enthält die Webanwendung, den Server, drei Collectors und ihre Laufzeitabhängigkeiten. Plattformen und Modellanbieter können Gebühren erheben.

| Quelle | Abonnements | Voraussetzungen |
| --- | --- | --- |
| X API | Gefolgte Konten, Listen, einzelne Autoren | Eigene X-Entwickler-App und OAuth-2.0-Autorisierung |
| YouTube | Einzelne Kanäle, Abonnements Ihres Kontos | Eigener API-Schlüssel. Für die Kontosynchronisierung zusätzlich OAuth mit Lesezugriff. Siehe [Einrichtung](YOUTUBE.md). |
| Xiaoyuzhou | Einzelne Sendungen, Abonnements Ihres Kontos | Manuelles Hinzufügen ohne Anmeldung. Installieren Sie Chrome oder Chromium und scannen Sie den QR-Code mit Ihrem Konto, um Abonnements zu synchronisieren. |

```sh
tar -xzf silkreader-0.9.0.tar.gz
cd silkreader-0.9.0
./start.sh
```

Öffnen Sie die im Terminal angezeigte lokale Adresse. Wählen Sie gemäß der [Installationsanleitung](INSTALL.md) die Sprachen, verbinden Sie ein Modell, bestätigen Sie die Kategorien und richten Sie die gewünschten Collector-Instanzen ein. Aktivieren Sie eine Quelle und starten Sie den ersten Abruf. Standardmäßig ist der Zugriff nur lokal möglich. Die Datenbank liegt außerhalb des Programmverzeichnisses.

Bei geplanten Abrufen ermittelt der X-Collector fehlende Originalautoren von Reposts in Sammelanfragen. Ist ein Original nicht verfügbar, speichert er die übrigen Beiträge trotzdem. Diese Anfragen können zusätzliches API-Kontingent verbrauchen. Siehe [Fehlerbehebung](INSTALL.md#数据与故障排查).

## Oberfläche und Übersetzungen

Wählen Sie die Sprache der Oberfläche und die Zielsprache für Übersetzungen im ersten Einrichtungsschritt oder unter **Einstellungen → System**. Beide Menüs bieten Englisch, vereinfachtes Chinesisch, Japanisch, Spanisch, Arabisch, Portugiesisch, Hindi, Indonesisch, Vietnamesisch, Thailändisch, Koreanisch, Türkisch, Persisch, Französisch und Deutsch. Neue Installationen übernehmen die Browsersprache, bei nicht unterstützten Sprachen Englisch. Bestehende Installationen behalten die gespeicherte Auswahl. Ohne gespeicherte Auswahl bleibt Chinesisch eingestellt. Beim Wechsel der Oberfläche fragt Silk, ob Sie auch die Zielsprache ändern möchten. Wenn Sie nur die Zielsprache ändern, bleibt die Oberfläche unverändert.

Gespeicherte Übersetzungen bleiben erhalten. Wenn Sie einen Artikel erneut abrufen oder eine Übersetzung aus- und wieder einblenden, prüft Silk ihre Sprache. Weicht sie von der aktuellen Zielsprache ab, bietet Silk eine neue Übersetzung an. Lehnen Sie ab, bleibt die bisherige Version erhalten. Silk speichert pro Inhalt eine Übersetzung und ersetzt sie erst nach einer erfolgreichen Neuübersetzung.

## Funktionen

- **Zeitleiste anpassen.** Abonnieren Sie gefolgte X-Konten, Listen oder Autoren. Filtern Sie nach Lesestatus, Zeitraum, Bewertung, Kategorie oder Medientyp.
- **Manuelle Abonnements verwalten.** Auf Autoren-, Kanal- und Sendungsseiten steht „Abonniert“ nur bei aktiven manuellen Abonnements. Wenn Sie das Abo in Silk beenden, bleiben die Kontosynchronisierung und die bisherigen Inhalte erhalten.
- **Standardkategorien festlegen.** Ordnen Sie X-Autoren, YouTube-Kanälen und Xiaoyuzhou-Sendungen in den Abo-Einstellungen eine Kategorie zu. Silk erfasst Autoren beim Speichern ihrer X-Beiträge. Wählen Sie „Abonnieren“, um regelmäßig neue Beiträge abzurufen.
- **Videos und Podcasts nachholen.** Aktualisieren Sie die Seite eines YouTube-Kanals oder einer Xiaoyuzhou-Sendung oder laden Sie ältere Inhalte nach. Videos und Folgen erscheinen in der Zeitleiste. Wählen Sie den gesamten Zeitraum, um nach dem ursprünglichen Veröffentlichungsdatum zu suchen.
- **Zusammenhänge verstehen.** Lesen Sie Diskussionen, rufen Sie frühere Beiträge ab, übersetzen Sie Texte und stellen Sie der KI Fragen.
- **Inhalte wiederfinden.** Durchsuchen Sie die abgerufenen Beiträge, verwalten Sie Lesezeichen und prüfen Sie einzelne Aufgaben im Abrufprotokoll.
- **Version prüfen.** Öffnen Sie **Einstellungen → System**. Bei einer Paketinstallation sehen Sie auch den zugehörigen Commit.

## Mitwirken

Verwenden Sie den von der Projektleitung angegebenen Branch `feature` oder `feature/<Name>`. [Erstellen Sie die Anwendung aus dem Quellcode](INSTALL.md#从源码构建) und führen Sie die Tests aus. Richten Sie Ihren Pull Request an diesen Branch und beschreiben Sie die Prüfschritte. Überlassen Sie die Aktualisierung von `.silk/sync.json` dem Synchronisierungswerkzeug. Nach erfolgreicher Abnahme wird der Stand in `main` übernommen und mit einem Release-Tag versehen.

Silk Reader steht unter der [MIT-Lizenz](LICENSE). Lizenzen und Urheberangaben zu den enthaltenen Komponenten finden Sie in [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).
