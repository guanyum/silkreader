# Silk Reader

[English](README.md) · [简体中文](README.zh-CN.md) · [Français](README.fr.md) · [Español](README.es.md) · [Deutsch](README.de.md)

Retrouvez les nouveautés de X, YouTube et Xiaoyuzhou dans un seul fil. Filtrez les publications par catégorie ou par note, lisez le texte original et sa traduction, regardez des vidéos, écoutez des podcasts et enregistrez du contenu pour plus tard.

## Avant de télécharger

Silk Reader est un lecteur indépendant à héberger soi-même. Les plateformes prises en charge ne lui sont pas affiliées et ne le parrainent pas. Respectez les lois et les conditions de chaque plateforme. Utilisez uniquement les comptes et identifiants auxquels vous avez droit pour accéder aux contenus autorisés. Ne contournez ni la connexion, ni le paiement, ni les limites de fréquence ou de quota. Évitez toute collecte massive abusive, perturbation des services, surveillance de personnes ou atteinte à la vie privée. Ne copiez, ne diffusez et ne vendez aucun contenu sans autorisation.

La licence MIT couvre le logiciel. Elle n’accorde aucun droit sur les données, contenus, marques ou API de tiers. Il vous appartient de vérifier les autorisations et les règles de traitement des données. En utilisant les fonctions YouTube, vous acceptez les [conditions d’utilisation de YouTube](https://www.youtube.com/t/terms). Avant tout téléchargement, consultez la [notice de confidentialité, les flux de données et la révocation des accès](PRIVACY.md), l’[accord développeur de X](https://docs.x.com/developer-terms/agreement), les [règles de YouTube pour les développeurs](https://developers.google.com/youtube/terms/developer-policies) et les [conditions de Xiaoyuzhou](https://post.xiaoyuzhoufm.com/podcast-agreement/).

## Installation

Vérifiez la somme SHA-256 du fichier à l’aide des notes de version. Pour une première installation, utilisez un répertoire de données vide. Si le dépôt est privé, connectez-vous à GitHub avec un compte autorisé.

**[Télécharger Silk Reader v0.9.0 · silkreader-0.9.0.tar.gz](https://github.com/guanyum/silkreader/releases/download/v0.9.0/silkreader-0.9.0.tar.gz)**

[Installation et comptes](INSTALL.md) · [Mises à niveau et sauvegardes](UPGRADE.md) · [Compilation depuis les sources](INSTALL.md#从源码构建) (guides en chinois)

![Fil sur ordinateur, sur deux colonnes et filtré par catégorie](assets/desktop.png)

<details>
<summary>Voir le fil sur mobile</summary>

<img src="assets/mobile.png" width="390" alt="Les mêmes publications et traductions sur téléphone">

</details>

Les comptes, publications et illustrations servent d’exemples.

## Architecture

![Les collecteurs transmettent les nouveautés de X, YouTube et Xiaoyuzhou à Silk Server. Le serveur les stocke dans SQLite, fait appel aux modèles d’IA selon les besoins et affiche un fil unique dans le navigateur.](assets/architecture.svg)

Les collecteurs peuvent fonctionner sur la même machine que Silk Server ou sur des machines distinctes, même dans des régions différentes.

## Premiers pas

Prévoyez Node.js 24 et une clé API OpenAI ou DeepSeek, ou une autorisation ChatGPT. Choisissez au moins un collecteur. L’archive contient l’application web, le serveur, trois collecteurs et leurs dépendances d’exécution. Les plateformes et les fournisseurs de modèles peuvent facturer l’utilisation de leurs services.

| Source | Abonnements possibles | Prérequis |
| --- | --- | --- |
| X API | Fil des abonnements, listes, auteurs | Votre application de développement X et une autorisation OAuth 2.0 |
| YouTube | Chaînes, abonnements du compte | Votre clé API. La synchronisation du compte nécessite aussi une autorisation OAuth en lecture seule. Voir le [guide de configuration](YOUTUBE.md). |
| Xiaoyuzhou | Émissions, abonnements du compte | Ajout manuel sans connexion. Pour synchroniser le compte, installez Chrome ou Chromium et scannez le code QR avec votre compte. |

```sh
tar -xzf silkreader-0.9.0.tar.gz
cd silkreader-0.9.0
./start.sh
```

Ouvrez l’adresse locale indiquée dans le terminal. Suivez le [guide d’installation](INSTALL.md) pour choisir les langues, connecter un modèle, confirmer les catégories et connecter les instances de collecte. Activez une source et lancez la première collecte. Par défaut, seul l’ordinateur local peut se connecter. La base de données reste en dehors du répertoire du programme.

Lors de la collecte planifiée, le collecteur X recherche par lots les auteurs d’origine manquants des republications. Si l’original est indisponible, les autres publications sont tout de même enregistrées. Ces recherches peuvent consommer du quota d’API supplémentaire. Voir le [dépannage](INSTALL.md#数据与故障排查).

## Langues de l’interface et des traductions

Choisissez les deux langues à la première étape de la configuration ou dans **Paramètres → Système**. Les deux menus proposent l’anglais, le chinois simplifié, le japonais, l’espagnol, l’arabe, le portugais, l’hindi, l’indonésien, le vietnamien, le thaï, le coréen, le turc, le persan, le français et l’allemand. À la première installation, Silk reprend la langue du navigateur ou utilise l’anglais si elle n’est pas prise en charge. Les installations existantes conservent les langues enregistrées ou, à défaut, le chinois. Lorsque vous changez la langue de l’interface, Silk vous propose aussi de modifier la langue cible. Changer uniquement la langue cible ne modifie pas l’interface.

Les traductions existantes restent en place. Si vous récupérez un article à nouveau ou si vous masquez puis réaffichez une traduction dans une autre langue que la langue cible, Silk vous propose de retraduire le texte. Un refus conserve la version précédente. Le serveur ne garde qu’une traduction par contenu et la remplace une fois la nouvelle traduction réussie.

## Fonctionnalités

- **Personnalisez votre fil.** Suivez les comptes auxquels vous êtes abonné sur X, des listes et des auteurs. Filtrez par état de lecture, période, note, catégorie ou type de média.
- **Gérez les abonnements manuels.** Les pages des auteurs, chaînes et émissions indiquent « Abonné » uniquement pour les abonnements manuels actifs. La résiliation dans Silk conserve la synchronisation du compte et les contenus déjà collectés.
- **Attribuez une catégorie par défaut** aux auteurs X, chaînes YouTube et émissions Xiaoyuzhou dans les paramètres d’abonnement. Silk répertorie les auteurs X lors de la collecte. Choisissez « S’abonner » pour vérifier régulièrement leurs nouveautés.
- **Retrouvez des vidéos et des podcasts.** Actualisez la page d’une chaîne YouTube ou d’une émission Xiaoyuzhou, ou récupérez des contenus plus anciens. Les vidéos et épisodes rejoignent le fil. Sélectionnez toute la période pour les consulter par date de publication d’origine.
- **Comprenez le contexte.** Lisez les réponses, récupérez les publications précédentes, traduisez du texte et échangez avec l’IA.
- **Revenez sur vos lectures.** Recherchez une publication collectée, gérez vos favoris et vérifiez chaque tâche dans le journal des collectes.
- **Vérifiez la version** dans **Paramètres → Système**. Les versions distribuées indiquent aussi le commit de compilation.

## Contribuer

Utilisez la branche `feature` ou `feature/<nom>` indiquée par le responsable du projet. Suivez les instructions pour [compiler depuis les sources](INSTALL.md#从源码构建) et exécutez les tests. Ciblez cette branche dans votre pull request et joignez les étapes de vérification. Laissez l’outil de synchronisation gérer `.silk/sync.json`. Une fois la version validée, le responsable la fusionne dans `main` et crée le tag de publication.

Silk Reader est distribué sous [licence MIT](LICENSE). Les licences et attributions des composants inclus figurent dans [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).
