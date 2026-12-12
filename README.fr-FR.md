<div align="center">

# <img src="images/brand/VRCX_DLC0.png" alt="VRCX_DLC0 Logo" width="25"> VRCX_DLC0

### VRCX, plus léger et plus rapide.

[English](README.md) | Français | [简体中文](README.zh-CN.md) | [繁體中文](README.zh-Hant.md) | [日本語](README.ja-JP.md) | [한국어](README.ko-KR.md)

[![License](https://img.shields.io/badge/license-GPL--3.0-4c566a?style=flat&labelColor=1f2328)](LICENSE)

[![Télécharger](https://img.shields.io/badge/Download%20VRCX_DLC0-4340a2?style=for-the-badge)](https://github.com/Freegg-top/VRCX_DLC0/releases/latest)

Windows · macOS · Linux

</div>

> [!NOTE]
> **VRCX_DLC0** est une édition modifiée (fork) de [VRCX-0](https://github.com/Map1en/VRCX-0) par Map1en. Elle conserve la licence GPL-3.0, les mentions de droits d'auteur et les crédits de l'amont — voir [FORK_NOTICE.md](FORK_NOTICE.md).

> [!NOTE]
> Cette traduction n'est peut-être pas à jour. Consultez la
> [version anglaise](README.md) pour les informations les plus récentes.

VRCX-0 est une réécriture de [VRCX](https://github.com/vrcx-team/VRCX) sur une base native Rust (Tauri + React) par
l'un de ses anciens mainteneurs, permettant de meilleures performances : Des
années de données maintenues, ainsi qu'une utilisation mémoire et taille
d'installation bien plus petites que l'originel.

Au premier lancement, vos données et paramètres VRCX sont automatiquement
transférés. Les données originelles ne sont pas modifiées — vous pouvez
réutiliser VRCX à tout moment.

VRCX est une version stable tandis que VRCX-0 est l'endroit où les
nouvelles fonctionnalités sont créées.

## Installation

Récupérez la
[dernière version](https://github.com/Freegg-top/VRCX_DLC0/releases/latest) pour
votre plateforme :

| Platforme             | Fichier                                        |
| --------------------- | ---------------------------------------------- |
| Windows               | `VRCX_DLC0_<version>_windows_x86_64_setup.exe` |
| macOS (Apple Silicon) | `VRCX_DLC0_<version>_macos_aarch64.dmg`        |
| macOS (Intel)         | `VRCX_DLC0_<version>_macos_x86_64.dmg`         |
| Linux                 | `.AppImage`, `.deb`, or `.rpm`                 |

L'installation est unique — VRCX-0 se mettra à jour automatiquement.

Vous venez de l'ancien VRCX_DLC ? Installez VRCX_DLC0 à côté, importez vos données, puis
désinstallez l'ancienne version — dans cet ordre : la désinstaller d'abord supprime le
dossier dont l'import a besoin. Voir [le guide de migration (en anglais)](guides/upgrade-from-vrcx-dlc.md).

## L'important

- **Des années de données ne le ralentiront pas** — Les données qui
  ralentissaient VRCX n'affectent pas VRCX-0. Celui-ci fonctionne tout aussi
  bien sur un PC bas de gamme que sur un serveur personnel.
- **Utilisation mémoire 50% à 70% inférieure à VRCX** lors d'une utilisation
  normale
- le **mode arrière-plan** réduit l'utilisation mémoire à une dizaine de Mo
  tout en maintenant les fonctionnalités essentielles.
- **Plus petit qu'un bundle d'avatar** — Seulement 10 Mo à installer. Prend un
  peu plus de 30 Mo sur le disque et est environ 10 fois plus petit que VRCX
- **Zero problème de migration** — Votre base de données et paramètres VRCX
  sont importés automatiquement ; les données originelles ne sont pas
  modifiées

De plus :

- **IA Sociale** — Un assistant qui vous conseille sur vos relations VRChat :
  Demandez avec qui vous jouez le plus, de qui vous éloignez-vous ou bien
  l'heure idéalle pour jouer avec vos amis. Connectez votre propre IA pour
  commencer.
- **Serveur MCP** — Laissez un outil IA accéder à vos données sociales, bien
  plus flexible que l'assistant fourni ; recommandé pour les utilisateurs
  expérimentés
- **Historique local par compte** — les journaux de jeu et l'historique propre
  à chaque compte sont stockés séparément ; ainsi, lorsque vous utilisez
  plusieurs comptes, vos activités ne sont plus regroupées dans un seul fil
  d'actualité.
- **Sauvegarde et restauration** — Sauvegarde compressée en un clic de votre base de données, avec des sauvegardes automatiques programmées et plusieurs versions ; restaurer grâce à n'importe quelle sauvegarde
- **Collection de monde partageable** — Transformez vos mondes préférés en une
  page partageable que d'autres peuvent parcourir, ouvrir ou importer ; permet
  également de partager des liens vers des mondes et des avatars individuels
- **Social Automation** — Modifiez automatiquement votre statut et votre
  biographie en fonction de l'heure, du type d'instance ou de la personne avec
  laquelle vous êtes ; acceptez automatiquement les demandes d'invitation ;
  rétablissez votre état précédent lorsque les règles expirent
- **Overlay VR de poignée** — Prend en charge OpenVR (SteamVR) et
  **OpenXR sur Linux (testé avec WiVRn)**
- **Thèmes communautaires** — Parcourez et installez des thèmes à partir d'un
  catalogue, définissez une image d'arrière-plan personnalisée et superposez
  votre propre feuille de style CSS
- **Notifications** — Bureau, synthèse vocale, overlay VR et de poignet, ainsi que webhooks : cinq
  canaux configurables indépendamment selon le type d'événement ; les webhooks
  utilisent un format compatible avec Discord
- Compatible avec la navigation par clavier
- Intégration par API pour des applications tierces — données d'instances en temps réel en jeu ; voir
  [guides/integration-api.md](guides/integration-api.md) (en anglais)
- Mode "sans tête" pour les configurations avancées — voir
  [guides/headless.md](guides/headless.md) (en anglais)

## Licence

VRCX_DLC0 est sous Licence publique générale GNU v3.0 (GPLv3), héritée de VRCX-0.

VRCX_DLC0 n'est pas approuvé par VRChat Inc. VRChat et toutes les propriétés
associées sont des marques ou des marques déposées de VRChat Inc.

## Crédits

VRCX_DLC0 est une édition modifiée de [VRCX-0](https://github.com/Map1en/VRCX-0) par Map1en.
Les mentions de droits d'auteur, de licence et de tiers de l'amont sont conservées
telles quelles dans [LICENSE](LICENSE), [LICENSES/](LICENSES) et [NOTICE](NOTICE).
[FORK_NOTICE.md](FORK_NOTICE.md) détaille ce que cette édition change et
quels services de l'amont sont encore utilisés.

## Contribuer

Suivez ces étapes pour contribuer ou créer VRCX_DLC0 localement. Veuillez lire
[CONTRIBUTING.md](CONTRIBUTING.md) avant de contribuer.

Configuration requise : Node.js ≥ 24.10, npm ≥ 11.5 et une chaîne d'outils
Rust stable via rustup.
Sur Windows, installez **Visual Studio** avec la charge de travail
**Développement Desktop en C++**.
Sur Linux, installez aussi les paquets système listés dans les
[prérequis de Tauri](https://v2.tauri.app/start/prerequisites/#linux).

```bash
git clone https://github.com/Freegg-top/VRCX_DLC0
cd VRCX_DLC0

npm install
```

Démarrer un serveur test :

```bash
npm run tauri:dev
```

Build pour une release (Ignore la connexion et l'installateur) :

```bash
npm run tauri:build -- --no-sign --no-bundle
```
