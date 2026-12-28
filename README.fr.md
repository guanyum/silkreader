# Silk Reader

**Sortez de votre bulle. Une lecture douce comme la soie.**

[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [Español](README.es.md) · [العربية](README.ar.md) · [Português](README.pt.md) · [हिन्दी](README.hi.md) · [Bahasa Indonesia](README.id.md) · [Tiếng Việt](README.vi.md) · [ไทย](README.th.md) · [한국어](README.ko.md) · [Türkçe](README.tr.md) · [فارسی](README.fa.md) · **[Français](README.fr.md)** · [Deutsch](README.de.md)

Silk Reader est un lecteur que vous hébergez vous-même. Abonnez-vous à des comptes X, à des chaînes YouTube et à des podcasts Xiaoyuzhou. Silk vérifie régulièrement les nouveautés.

https://github.com/user-attachments/assets/b0d1e97e-9509-4661-8b03-1f695f581b32

[▶ Voir la démo en anglais · 2 min](assets/demo.en.mp4)

- **Commencez par les publications les mieux notées.** Affichez les publications non lues des dernières 24 heures, gardez celles notées de 6 à 10 et triez-les par note décroissante. Silk les marque automatiquement comme lues à mesure que vous parcourez le fil.
- **Choisissez une catégorie.** Dans les transports, sélectionnez « IA » pour suivre l’actualité sur X. À la salle de sport, passez à « Finance » pour regarder des vidéos longues sur YouTube.
- **Suivez les discussions.** Passez à « Citations » pour lire ensemble la publication d’origine et les réponses. Traduisez les textes directement dans le fil et posez vos questions à l’IA.
- **Gardez des contenus pour plus tard.** Ajoutez une vidéo à « À lire plus tard » si vous manquez de temps. Retrouvez les articles de vos favoris par mot-clé.

**L’interface et la traduction sont disponibles en 15 langues.** Vous pouvez choisir chacune séparément. Au premier démarrage, Silk reprend la langue du navigateur si elle est prise en charge, sinon l’anglais. Vous pouvez ensuite modifier ces choix dans « Paramètres → Système ».

<details>
<summary>Voir les langues disponibles</summary>

Chinois simplifié, anglais, japonais, coréen, français, allemand, espagnol, portugais, arabe, persan, turc, hindi, indonésien, vietnamien et thaï.

</details>

![Fil sur ordinateur avec filtres par statut de lecture, note et date, et catégories à gauche](assets/desktop.en.png)

<details>
<summary>Voir le fil sur mobile (les deux captures utilisent des données d’exemple)</summary>

<img src="assets/mobile.en.png" width="340" alt="Fil sur une colonne et filtre par catégorie sur mobile">

</details>

## Architecture

![Les collecteurs de X, YouTube et Xiaoyuzhou transmettent les nouveautés à Silk Server pour former un seul fil dans le navigateur. Ils peuvent fonctionner sur la même machine que le serveur ou sur des machines distinctes, même sur des sites différents.](assets/architecture.svg)

Chaque collecteur interroge sa plateforme. Le serveur enregistre les publications et leur statut de lecture dans SQLite. Vous pouvez choisir des modèles différents pour le classement par catégorie, la notation, la traduction et les questions-réponses. Lors de la lecture audio ou vidéo, le navigateur contacte le service multimédia.

## Installation

Démarrez **Silk Server**, créez une instance dans le navigateur et téléchargez sa configuration. Utilisez ensuite ce fichier pour démarrer le **collecteur**. Une seule plateforme suffit pour commencer.

![Après le démarrage du serveur, connectez un modèle, confirmez les catégories et ajoutez une instance. Démarrez le collecteur sur la même machine ou une autre. Une fois en ligne, ajoutez vos abonnements et lancez la première collecte.](assets/install.svg)

Installez Node.js 24 et prévoyez un shell POSIX. Vous pouvez utiliser un abonnement ChatGPT ou l’API officielle d’OpenAI ou de DeepSeek. Les plateformes et les fournisseurs de modèles peuvent facturer leurs services. Avant l’installation, lisez la section « Données et confidentialité » et la [notice de confidentialité](PRIVACY.md).

<details>
<summary>Instructions à copier pour votre assistant de programmation</summary>

> Télécharge la version officielle de Silk Reader depuis la page Releases de https://github.com/guanyum/silkreader et vérifie la somme SHA-256. Si aucune version officielle n’est disponible, arrête-toi et préviens-moi. Conserve les données existantes et démarre le serveur uniquement en local. Donne-moi l’adresse de l’assistant de configuration. Attends que je vérifie le modèle, confirme les catégories, crée une instance et télécharge sa configuration. Démarre le collecteur sur la machine de mon choix, puis aide-moi à vérifier que l’instance est en ligne et à consulter le résultat de la première collecte. Je saisirai moi-même les clés et les informations d’autorisation.

</details>

### Démarrer le serveur

Téléchargez [Silk Reader v0.9.0 · silkreader-0.9.0.tar.gz](https://github.com/guanyum/silkreader/releases/download/v0.9.0/silkreader-0.9.0.tar.gz) et comparez sa somme SHA-256 à celle de la [page des versions](https://github.com/guanyum/silkreader/releases). L’archive contient les trois collecteurs et les dépendances nécessaires à leur exécution.

Dans le dossier de téléchargement, exécutez les commandes suivantes.

```sh
tar -xzf silkreader-0.9.0.tar.gz
cd silkreader-0.9.0
./start.sh
```

Laissez le terminal ouvert. Sur la même machine, ouvrez dans le navigateur l’adresse indiquée par le terminal, par défaut `http://127.0.0.1:3000`. L’assistant de configuration ne demande aucune authentification. Ne l’exposez pas directement à Internet.

### Étape 1 · Connecter un modèle d’IA

Choisissez séparément la langue de l’interface et celle des traductions. Avec un abonnement ChatGPT, suivez la procédure d’autorisation et collez l’URL de retour complète. Avec l’API officielle d’OpenAI ou de DeepSeek, saisissez la clé API correspondante. Cliquez sur « Vérifier la connexion ».

<img src="assets/setup.png" width="350" alt="Première étape de l’assistant en quatre étapes, avec le choix des langues et du modèle d’IA">

### Étape 2 · Confirmer les catégories

Gardez les catégories proposées ou renommez-les, réorganisez-les, ajoutez-en ou supprimez-en. Vous pouvez par exemple renommer « Investissement » en « Finance ». Cliquez sur « Confirmer les catégories ».

### Étape 3 · S’abonner à une première source

**Créez d’abord une instance.** Cliquez sur « Ajouter une instance », choisissez la plateforme et la machine d’installation, puis indiquez l’adresse du serveur accessible depuis le collecteur.

- **A · Sur le serveur.** Utilisez l’adresse locale indiquée dans le terminal.
- **B · Sur un autre appareil.** Configurez un accès HTTPS restreint au serveur sur un réseau privé ou via un VPN. Indiquez l’adresse HTTPS accessible depuis la machine du collecteur. Pour X, l’accès doit aussi prendre en charge WebSocket sécurisé (WSS).

<img src="assets/instance.png" width="350" alt="Ajout d’une instance YouTube avec choix de la machine et saisie de l’adresse du serveur">

Cliquez sur « Créer l’instance et obtenir la configuration » → « Télécharger la configuration de l’instance ». Chaque instance a son propre fichier. Conservez l’adresse du serveur et le jeton, puis complétez la configuration selon la plateforme.

| Plateforme | Avant le démarrage |
| --- | --- |
| X | Conservez le fichier téléchargé. Accordez l’autorisation une fois l’instance en ligne. |
| YouTube | Renseignez `COLLECTOR_YOUTUBE_API_KEY`. La synchronisation des abonnements du compte nécessite aussi une [autorisation en lecture seule](YOUTUBE.md). Python 3 aide à identifier les Shorts. |
| Xiaoyuzhou | L’ajout manuel d’un podcast ne nécessite aucune connexion. Pour synchroniser les abonnements par code QR, retirez le `#` au début de la ligne `COLLECTOR_XYZ_CHROMIUM_PATH` et indiquez le chemin de l’exécutable de Chrome ou Chromium. |

**Démarrez ensuite le collecteur.** Suivez la procédure A ou B selon la machine choisie. Les exemples utilisent YouTube. Remplacez `silk-youtube-api-4.env` par le nom du fichier téléchargé et choisissez le dossier de votre plateforme.

| Plateforme | A · Nom du fichier sur la même machine | B · Dossier sur l’autre machine |
| --- | --- | --- |
| X | `x-api.env` | `collector-x-api/` |
| YouTube | `youtube-api.env` | `collector-youtube-api/` |
| Xiaoyuzhou | `xyz.env` | `collector-xyz/` |

#### A · Sur le serveur

Le lanceur lit un fichier de configuration local par plateforme. Ouvrez un second terminal et utilisez le nom de la colonne A. Si vous avez défini `SILK_DATA_DIR` au démarrage du serveur, indiquez le même chemin absolu dans ce terminal. Si `EEXIST` s’affiche, le fichier existant est intact. Vérifiez à quelle instance il appartient avant de continuer.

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

Dans le terminal du serveur, appuyez sur Ctrl+C puis relancez `./start.sh`. Actualisez la page de l’assistant. Si un collecteur est mal configuré, le lanceur signale l’erreur et ignore uniquement ce collecteur. Le serveur et les autres collecteurs correctement configurés démarrent normalement. Corrigez la configuration et répétez les étapes de redémarrage.

Tant que le lanceur fonctionne, il redémarre automatiquement tout collecteur YouTube ou Xiaoyuzhou qui s’arrête. En cas d’arrêts répétés, le délai entre les tentatives augmente progressivement jusqu’à 60 secondes. L’arrêt du lanceur avec Ctrl+C annule les tentatives en attente.

#### B · Sur un autre appareil

Laissez le serveur tourner sur la machine d’origine. Sur celle du collecteur, installez Node.js 24 et décompressez la même version de Silk Reader. Transférez le fichier de configuration de manière sécurisée et placez-le dans le dossier de la colonne B, sans le renommer. Pour plusieurs instances de la même plateforme, décompressez chaque copie dans un dossier distinct afin de séparer leurs données.

Sur la machine du collecteur, ouvrez le dossier Silk Reader décompressé et exécutez ces commandes.

```sh
cd collector-youtube-api
chmod 600 silk-youtube-api-4.env
node --env-file=silk-youtube-api-4.env service.mjs
```

Laissez ce terminal ouvert. Seul le collecteur choisi doit fonctionner sur cette machine. Il est inutile d’y lancer un second serveur.

#### Ajouter des abonnements une fois l’instance en ligne

Revenez à l’étape 3 dans le navigateur.

- **X** · Cliquez sur « Configurer l’application X », autorisez votre propre application X via OAuth 2.0 et choisissez le fil des abonnements, une liste ou un compte.
- **YouTube** · Ajoutez une chaîne et choisissez sa catégorie, ou utilisez les abonnements du compte autorisé.
- **Xiaoyuzhou** · Ajoutez un podcast ou scannez le code QR pour synchroniser les abonnements du compte.

Activez au moins un abonnement, puis cliquez sur « Confirmer les sources ».

### Étape 4 · Lancer la première collecte

Vérifiez le modèle, les catégories et les sources, puis cliquez sur « Lancer la première collecte ». Dès que la vérification d’au moins un abonnement réussit, cliquez sur « Entrer dans Silk ». Consultez le résultat dans « Collectes », même si aucun nouveau contenu n’a été trouvé.

<details>
<summary>Facultatif · Lire à distance sur mobile avec Cloudflare Tunnel et Zero Trust</summary>

Si vous lisez uniquement en local, ignorez cette section. Pour l’accès à distance, **Access vérifie votre identité et Tunnel transmet les requêtes**. Le navigateur utilise un nom de domaine public. Le serveur reste en écoute sur l’adresse locale, sans ouvrir le port 3000 sur Internet.

1. **Limitez d’abord l’accès.** Dans Cloudflare Zero Trust, ouvrez « Access controls → Applications » et créez une [application auto-hébergée](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/). Choisissez un sous-domaine dédié géré par Cloudflare, par exemple `silk.example.com`. Laissez le chemin vide pour protéger tout le site. Ajoutez une règle Allow limitée à votre adresse e-mail. Vous pouvez utiliser un [code à usage unique par e-mail](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/).
2. **Connectez la machine.** Dans « Networking → Tunnels », [créez un tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/) et suivez les instructions pour exécuter `cloudflared` sur la machine du serveur. Dans « Routes → Add route → Published application », faites pointer le même nom de domaine vers `http://127.0.0.1:3000` en utilisant le port indiqué par le lanceur. Activez **Protect with Access** et choisissez l’application créée à l’étape précédente.
3. **Vérifiez les accès.** Sur votre téléphone, ouvrez l’accueil et `/api/version` en navigation privée. Sans connexion, les deux adresses doivent exiger une authentification ou refuser l’accès. Connectez-vous avec l’adresse autorisée et vérifiez que le fil s’affiche. Si le contenu reste accessible sans connexion, désactivez la route et vérifiez la règle Access.

**Les collecteurs conservent leur adresse de connexion.** Utilisez l’adresse locale sur la même machine ou l’adresse HTTPS privée à distance. Le jeton d’instance Silk ne remplace pas l’authentification du navigateur. Les collecteurs ne gèrent pas les [jetons de service Access](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/). N’ouvrez pas pour autant l’accès à tout `/api/*`.

</details>

## Données et confidentialité

- **Quelles données sont conservées en local ?** La machine hébergeant Silk conserve les abonnements, les publications, les informations sur les médias, le statut de lecture, les favoris, les traductions et les identifiants. Le navigateur conserve les filtres et les préférences de lecture multimédia. Ne partagez ni vos clés, ni les URL de retour d’autorisation, ni votre base de données.
- **Que se passe-t-il avec l’accès à distance ?** Avec la configuration ci-dessus, Cloudflare traite les données d’authentification et les requêtes transmises par le tunnel. Gardez le jeton du tunnel en lieu sûr.
- **Quels usages sont autorisés ?** Accédez uniquement aux contenus autorisés et respectez les droits d’auteur, les limites d’accès, les [règles de X pour les développeurs](https://docs.x.com/developer-terms/policy) et les [conditions de Xiaoyuzhou](https://post.xiaoyuzhoufm.com/podcast-agreement/). N’utilisez pas les contenus de X pour entraîner des modèles de fondation. Silk utilise les services de l’API YouTube. En utilisant ces fonctions, vous acceptez les [conditions d’utilisation de YouTube](https://www.youtube.com/t/terms). Consultez les [règles de confidentialité de Google](https://policies.google.com/privacy).
- **Comment arrêter la collecte et effacer les données ?** Suspendez la collecte dans « Paramètres → Sources » et révoquez les autorisations sur [Google](https://myaccount.google.com/permissions), [X](https://x.com/settings/connected_apps) ou la plateforme concernée. L’historique reste disponible jusqu’à sa suppression. Pour effacer intégralement une instance personnelle, arrêtez le service, puis supprimez ses données, ses identifiants, les données du navigateur et les sauvegardes. Si quelqu’un d’autre héberge votre instance, adressez-lui votre demande de suppression en privé.

La [licence MIT](LICENSE) couvre uniquement le logiciel. Voir aussi les [mentions relatives aux licences tierces](THIRD_PARTY_NOTICES).
