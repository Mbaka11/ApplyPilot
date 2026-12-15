# ApplyPilot pour Codex et Dot

Le serveur MCP utilise stdio et les modules de lecture du serveur Node. Le serveur HTTP est facultatif. Seule la création de dossiers nécessite Chrome et pdflatex. Aucune modification de la configuration Chrome n'est requise.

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

## Recherche automatique

Demander à Dot « Utilise $applypilot pour rechercher et classer les stages au Canada ». Le serveur interroge les sources à la demande. La planification est indépendante du dépôt.

- search_internships utilise la session du profil (term permet de la remplacer), une page publique LinkedIn pour category et jusqu'à huit portails Greenhouse dans boards. Par défaut, Stripe, Lyft, Robinhood, Affirm, Faire et Instacart. Désactiver LinkedIn avec linkedin=false. La requête publique contient la session, le domaine et la zone, sans CV ni coordonnées.
- Le filtrage Greenhouse repose sur le titre et une liste indicative de lieux canadiens, avec 12 fiches au maximum par entreprise. Une source indisponible reste signalée dans sources. Les offres identiques par entreprise, titre et lieu sont regroupées.
- analyze_internship accepte title, company, description et éventuellement location et term. Le calcul est local. Le score sur 100 additionne 10 points de base, 30 pour un domaine partagé, 10 par compétence citée (maximum 40) et 20 pour la session. Une autre session ou un doctorat indiqué dans le titre sans correspondance dans le profil retire 35 points par critère. Le score ne vérifie pas toutes les conditions d'admissibilité.
- Tests hors ligne avec node --test mcp/search.test.mjs et node mcp/check.mjs. Ajouter --live à cette dernière commande pour interroger les sources publiques.

## Préparation locale des candidatures

Demander « Utilise $applypilot pour préparer un dossier pour cette offre été 2027 » et joindre le lien ou le texte. Dot rédige le résumé du CV et la lettre à partir des données locales. Le septième outil MCP prepare_application reçoit ces textes et la fiche du poste. Il ne lance aucun autre modèle. Les CV de cvDir doivent avoir une source LaTeX compatible avec le moteur ApplyPilot. Les autres PDF restent consultables.

Ce seul outil écrit dans le suivi de Chrome et son journal CSV. Il génère les documents dans un dossier temporaire avant de publier le dossier en cours dans data/applications. Un doublon détecté renvoie le statut existant. Relire la lettre et le CV, puis activer la copie adaptée dans Chrome si souhaité. La préparation ne remplit aucun formulaire en ligne et ne soumet rien.

Tester avec node --test mcp/prepare.test.mjs dans un environnement équipé de Chrome et pdflatex. Le test utilise un profil isolé. Après mise à jour, ouvrir une nouvelle tâche locale pour charger les outils MCP.

## Remplissage et validation

Demander à Dot « Remplis le formulaire pour mon brouillon [entreprise et poste] et laisse-moi vérifier ». Le huitième outil MCP fill_application accepte uniquement un identifiant de brouillon en cours. Il ouvre un Chrome local visible, indépendant des onglets personnels. Garder la tâche locale active pendant la relecture. Une connexion ou une étape intermédiaire peut nécessiter une intervention dans cette fenêtre.

Le moteur reprend les règles de l’extension pour les champs simples vides et les champs de fichiers explicitement reconnus. Il vérifie la destination et accepte notamment le formulaire Greenhouse intégré dont le numéro correspond au poste. Il laisse les cases, les questions ambiguës et les contrôles complexes à la personne. Les fichiers sélectionnés peuvent être transmis immédiatement par le portail. Le bilan distingue sélection locale et pièces non confirmées. Aucune commande de soumission n’est fournie. La veille planifiée prépare uniquement les PDF.

Les copies lisibles dans data/generated/CV/draft et data/generated/Lettres/draft sont classées par entreprise et par poste. Le nom du PDF contient le type de document, le nom du profil et l’entreprise. Les originaux internes restent dans le suivi Chrome. Quand le contenu change, la prochaine exportation ajoute un suffixe pour préserver la version précédente. Tester avec node --test mcp/forms.test.mjs mcp/prepare.test.mjs.
