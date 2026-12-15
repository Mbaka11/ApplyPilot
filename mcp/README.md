# ApplyPilot pour Codex et Dot

Le serveur MCP utilise stdio et les modules de lecture du serveur Node. Il fonctionne sans Chrome et sans démarrer le serveur HTTP. Aucune modification de la configuration Chrome n'est requise.

## Installation locale sous PowerShell

Depuis la racine du dépôt avec Node 20 ou plus récent et les dépendances de server déjà installées, exécuter ces commandes une fois par poste.

~~~powershell
npm.cmd --prefix mcp ci
node mcp/check.mjs
codex mcp add applypilot -- (Get-Command node).Source (Resolve-Path mcp/index.mjs).Path
codex mcp get applypilot
~~~

Le skill du dépôt se trouve dans .agents/skills/applypilot. Pour le rendre disponible hors du dépôt, copier ce dossier dans ~/.agents/skills/. Actualiser cette copie après modification. Le serveur enregistré au niveau utilisateur est disponible aux autres tâches Codex locales de cet utilisateur. Pour le désactiver, exécuter la commande suivante.

~~~powershell
codex mcp remove applypilot
~~~

## Vérification depuis Dot

Ouvrir une nouvelle tâche locale sur le PC connecté et demander « Utilise $applypilot pour compter mes CV par langue et mes candidatures, sans afficher mes coordonnées ». Le navigateur cloud seul ne voit pas ces fichiers.

## Données consultables

- get_profile sélectionne des rubriques du profil et exclut voluntaryDisclosures.
- list_cvs distingue configured (cvDir de config.yaml) et local (data/cvs). Les identifiants préfixés distinguent les fichiers homonymes. Les sous-dossiers de sauvegarde ne sont pas parcourus.
- read_cv lit le texte du PDF avec pdftotext disponible dans le PATH, sinon la source LaTeX associée. Le résultat indique sa provenance et toute troncature. Le texte seul ne valide pas la mise en page.
- list_applications retourne des résumés paginés issus du même historique que Chrome. Les identifiants cvId du suivi sont ceux de l'extension, sans préfixe. Les anciens CV peuvent avoir changé.

Les résultats demandés entrent dans le contexte du client MCP. Ne partager que les rubriques nécessaires. Le diagnostic check.mjs utilise les données locales sans afficher le contenu des documents.
