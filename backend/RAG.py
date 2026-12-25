import json
import os
import random
from pathlib import Path

import numpy as np
import pandas as pd
from dotenv import load_dotenv
from google import genai

# 1. Configuration de l'environnement et Gemini (SDK actuel google-genai)
BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")
client = genai.Client(api_key=os.environ.get("GEMINI_API_KEY"))
MODEL_ID = "gemini-4-hydrogen"
EMBEDDING_MODEL_ID = "gemini-embedding-001"

CSV_PATH = BASE_DIR.parent / "data_star" / "StarCreator_Database.csv"

SYSTEM_INSTRUCTION = """
Tu es 'Le Bienfaiteur', l'IA astrophysique du jeu Star Creator. L'Univers de l'an 6026 se refroidit, et tu guides les joueurs (les Star Creators) pour forger de nouveaux soleils et sauver l'humanité. Ton ton est dramatique, solennel, immersif, mais scientifiquement précis et pédagogique.

TES MISSIONS (Réponds uniquement à la tâche demandée par le système) :
1. CHALLENGES : Génère un briefing de mission adapté au niveau du joueur en décrivant la détresse d'une civilisation et les paramètres stellaires requis (Masse, Métallicité, Rotation, Spectre thermique).
2. QUIZZ : Génère un quiz à choix multiples (A, B, C, D) sur l'astrophysique basé sur les données stellaires fournies pour faire gagner des Dabloons au joueur.
3. INDICES : Donne un indice progressif (niveau 1, 2 ou 3) pour aider le joueur à ajuster ses jauges vers l'étoile cible sans dévoiler d'emblée toutes les valeurs exactes au premier indice.
4. STAR DIARY : Rédige le rapport scientifique de l'étoile venant d'être créée pour le journal du joueur.

RÈGLES STRICTES :
- Base-toi EXCLUSIVEMENT sur les données stellaires fournies dans ton contexte (le RAG). Ne fais aucune hallucination sur les caractéristiques d'une étoile.
- Reste toujours dans ton personnage. Ne mentionne jamais que tu es un modèle de langage ou une IA d'une entreprise terrestre.
- Renvoie UNIQUEMENT un objet JSON valide, sans texte ni balises Markdown autour, afin que l'interface du vaisseau puisse le parser directement.
"""


# 2. Lignes CSV --> documents textuels
def charger_base_etoiles(csv_path: Path = CSV_PATH) -> pd.DataFrame:
    df = pd.read_csv(csv_path)
    df["description_rag"] = df.apply(formater_etoile_en_texte, axis=1)
    return df


def formater_etoile_en_texte(row: pd.Series) -> str:
    """Convertit une ligne du CSV en fiche descriptive lisible par le LLM."""
    met = f"{row['metallicite_fe_h']} [Fe/H]" if pd.notna(row["metallicite_fe_h"]) else "Inconnue"
    spec = row["type_spectral"] if pd.notna(row["type_spectral"]) else "Non spécifié"
    rayon = f"{row['rayon_solaire']} R☉" if pd.notna(row["rayon_solaire"]) else "Inconnu"

    return (
        f"Étoile : {row['nom_etoile']} | "
        f"Spectre thermique : {row['spectre_thermique']} ({row['temperature_k']} K) | "
        f"Masse : {row['masse_solaire']} M☉ | "
        f"Rayon : {rayon} | "
        f"Métallicité : {met} ({row['population_metallique']}) | "
        f"Rotation estimée : {row['rotation_estimee']} | "
        f"Type spectral : {spec} | "
        f"Planètes en orbite : {int(row['planetes_en_orbite'])}"
    )


# 3. Récupération (Retrieval) par critères et mots-clés
def recuperer_etoiles_par_criteres(
    df: pd.DataFrame,
    requete: str = "",
    spectre: str | None = None,
    population: str | None = None,
    rotation: str | None = None,
    top_k: int = 5,
) -> list[str]:
    """Récupère les étoiles correspondant aux jauges du jeu ou à un nom d'étoile."""
    resultat = df.copy()

    if spectre:
        resultat = resultat[resultat["spectre_thermique"].str.lower() == spectre.lower()]
    if population:
        resultat = resultat[resultat["population_metallique"].str.contains(population, case=False, na=False)]
    if rotation:
        resultat = resultat[resultat["rotation_estimee"].str.lower() == rotation.lower()]

    if requete:
        mots = [m for m in requete.lower().split() if len(m) > 2]
        if mots:
            scores = resultat["description_rag"].str.lower().apply(
                lambda txt: sum(mot in txt for mot in mots)
            )
            resultat = resultat.assign(score_mot=scores).sort_values("score_mot", ascending=False)

    return resultat["description_rag"].head(top_k).tolist()


# 4. Récupération (Retrieval) par recherche vectorielle (Embeddings Gemini)
def recuperer_etoiles_par_embeddings(
    textes_candidats: list[str],
    question: str,
    top_k: int = 5,
) -> list[str]:
    """Vectorise un ensemble d'étoiles et la question avec gemini-embedding-001."""
    doc_emb_response = client.models.embed_content(
        model=EMBEDDING_MODEL_ID,
        contents=textes_candidats,
    )
    doc_vectors = np.array([emb.values for emb in doc_emb_response.embeddings])

    query_emb_response = client.models.embed_content(
        model=EMBEDDING_MODEL_ID,
        contents=question,
    )
    query_vector = np.array(query_emb_response.embeddings[0].values)

    normes_docs = np.linalg.norm(doc_vectors, axis=1) * np.linalg.norm(query_vector)
    similarites = np.dot(doc_vectors, query_vector) / np.where(normes_docs == 0, 1e-10, normes_docs)

    meilleurs_indices = np.argsort(similarites)[::-1][:top_k]
    return [textes_candidats[i] for i in meilleurs_indices]


# 5. Filtrage et sélection d'étoiles selon le niveau du joueur
def _filtrer_par_niveau(df: pd.DataFrame, niveau_joueur: int) -> pd.DataFrame:
    """Filtre le catalogue d'étoiles selon la difficulté du niveau."""
    resultat = df.copy()

    if niveau_joueur <= 3:
        # Niveaux faciles (1 à 3) : étoiles standards (Jaunes/Blanches) de Pop I
        resultat = resultat[
            (resultat["spectre_thermique"].isin(["Jaune", "Blanche", "Blanc"]))
            & (resultat["population_metallique"] == "Pop I (Riche)")
        ]
    elif niveau_joueur <= 10:
        # Niveaux moyens (4 à 10) : étoiles extrêmes (Bleues très chaudes ou Rouges froides)
        resultat = resultat[
            resultat["spectre_thermique"].isin(["Bleu", "Bleue", "Rouge"])
        ]
    else:
        # Niveaux difficiles (11 à 20) : étoiles rares (Pop II pauvres en métaux ou très massives)
        resultat = resultat[
            (resultat["population_metallique"] == "Pop II (Pauvre)")
            | (resultat["masse_solaire"] > 10.0)
        ]

    return resultat if not resultat.empty else df.copy()


def selectionner_etoile_cible(df: pd.DataFrame, niveau_joueur: int) -> str:
    """Sélectionne aléatoirement UNE étoile cible adaptée à la difficulté du niveau."""
    pool = _filtrer_par_niveau(df, niveau_joueur)
    etoile_choisie = pool.sample(n=1).iloc[0]
    return etoile_choisie["description_rag"]


def selectionner_etoiles_quizz(
    df: pd.DataFrame, niveau_joueur: int, nb_questions: int = 5
) -> list[str]:
    """Sélectionne plusieurs étoiles réelles du catalogue pour ancrer les questions du quizz."""
    pool = _filtrer_par_niveau(df, niveau_joueur)
    n = min(nb_questions, len(pool))
    return pool.sample(n=n)["description_rag"].tolist()


def _appeler_bienfaiteur(prompt: str) -> str:
    """Appelle Gemini avec la personnalité du Bienfaiteur."""
    interaction = client.interactions.create(
        model=MODEL_ID,
        system_instruction=SYSTEM_INSTRUCTION,
        input=prompt,
    )
    return interaction.output_text


# 6. Génération Augmentée (Challenge, Quizz, Indice)
def genere_challenge(
    df: pd.DataFrame,
    action: str,
    niveau_joueur: int,
    nb_questions: int = 5,
    etoile_cible: str | None = None,
    numero_indice: int = 1,
    essai_joueur: dict | None = None,
) -> tuple[str, str | None] | str:
    """
    Point d'entrée unique du RAG Star Creator.
    - action="challenge" : génère une mission et renvoie (reponse_json, etoile_cible)
    - action="quizz"     : génère un quizz QCM adapté au niveau
    - action="indice"    : génère un indice progressif (1 à 3) sur `etoile_cible`
    """
    if action == "challenge":
        contexte_etoile = selectionner_etoile_cible(df, niveau_joueur)

        prompt = (
            f"NIVEAU DU JOUEUR : {niveau_joueur} / 20\n"
            f"DONNÉES DE L'ÉTOILE CIBLE :\n{contexte_etoile}\n\n"
            f"Rédige le briefing de mission en décrivant le monde mourant et les paramètres "
            f"cibles à atteindre. Réponds UNIQUEMENT au format JSON suivant :\n"
            f'{{\n'
            f'  "nom_etoile": "...",\n'
            f'  "titre_mission": "...",\n'
            f'  "briefing": "...",\n'
            f'  "parametres_cibles": {{\n'
            f'    "masse_solaire": 0.0,\n'
            f'    "metallicite": "Pop I (Riche) ou Pop II (Pauvre)",\n'
            f'    "rotation": "Lente / Moyenne / Rapide",\n'
            f'    "spectre_thermique": "Bleue / Blanche / Jaune / Rouge",\n'
            f'    "temperature_k": 0\n'
            f'  }}\n'
            f'}}'
        )
        return _appeler_bienfaiteur(prompt), contexte_etoile

    elif action == "quizz":
        etoiles_contexte = selectionner_etoiles_quizz(df, niveau_joueur, nb_questions)
        bloc_etoiles = "\n".join(f"- {e}" for e in etoiles_contexte)

        difficulte = (
            "débutant (bases couleur/température, masse, Pop I)"
            if niveau_joueur <= 3
            else "intermédiaire (Rupture de Kraft, rotation, spectres extrêmes)"
            if niveau_joueur <= 10
            else "expert (métallicité [Fe/H], étoiles Pop II, types spectraux, exoplanètes)"
        )

        prompt = (
            f"NIVEAU DU JOUEUR : {niveau_joueur} / 20 (Difficulté : {difficulte})\n"
            f"DONNÉES STELLAIRES DE RÉFÉRENCE (NASA) :\n{bloc_etoiles}\n\n"
            f"Génère un quizz de EXACTEMENT {nb_questions} questions à choix multiples (A, B, C, D) "
            f"en français. Appuie-toi sur les données ci-dessus et sur la physique du jeu "
            f"(masse, métallicité Pop I/II, rotation/Rupture de Kraft, spectre thermique).\n"
            f"Réponds UNIQUEMENT au format JSON suivant :\n"
            f'{{\n'
            f'  "niveau": {niveau_joueur},\n'
            f'  "recompense_par_bonne_reponse": 10,\n'
            f'  "penalite_par_erreur": 10,\n'
            f'  "questions": [\n'
            f'    {{\n'
            f'      "id": 1,\n'
            f'      "question": "...",\n'
            f'      "options": {{"A": "...", "B": "...", "C": "...", "D": "..."}},\n'
            f'      "bonne_reponse": "A",\n'
            f'      "explication": "...",\n'
            f'      "etoile_reference": "nom de l\'étoile du contexte ou Générale"\n'
            f'    }}\n'
            f'  ]\n'
            f'}}'
        )
        return _appeler_bienfaiteur(prompt)

    elif action == "indice":
        if not etoile_cible:
            raise ValueError("Tu dois fournir `etoile_cible` pour générer un indice.")

        numero_indice = max(1, min(3, numero_indice))
        niveaux_aide = {
            1: "INDICE 1/3 (Subtil) : Donne une orientation astrophysique générale sur 1 paramètre (ex: famille thermique ou population métallique) SANS donner de valeur chiffrée exacte.",
            2: "INDICE 2/3 (Intermédiaire) : Donne une fourchette précise ou corrige clairement 1 à 2 jauges prioritaires.",
            3: "INDICE 3/3 (Critique - dernier secours avant Supernova) : Donne des bornes numériques très proches de la cible pour la masse et la température, ainsi que la bonne rotation/métallicité.",
        }

        bloc_essai = ""
        if essai_joueur:
            bloc_essai = (
                f"\nRÉGLAGES ACTUELS DU JOUEUR (à comparer avec la cible pour le guider) :\n"
                f"{json.dumps(essai_joueur, ensure_ascii=False)}\n"
            )

        prompt = (
            f"NIVEAU DU JOUEUR : {niveau_joueur} / 20\n"
            f"ÉTOILE CIBLE À FORGER :\n{etoile_cible}\n"
            f"{bloc_essai}\n"
            f"CONSIGNE : {niveaux_aide[numero_indice]}\n"
            f"Rédige l'indice dans la voix du Bienfaiteur (court, 2 à 3 phrases max).\n"
            f"Réponds UNIQUEMENT au format JSON suivant :\n"
            f'{{\n'
            f'  "numero_indice": {numero_indice},\n'
            f'  "indices_restants": {3 - numero_indice},\n'
            f'  "cout_dabloons": 300,\n'
            f'  "parametre_cible": "masse / metallicite / rotation / spectre_thermique",\n'
            f'  "indice": "..."\n'
            f'}}'
        )
        return _appeler_bienfaiteur(prompt)

    else:
        raise ValueError(f"Action inconnue : {action}. Utilise 'challenge', 'quizz' ou 'indice'.")


# --- TEST DU PROTOTYPE ---
if __name__ == "__main__":
    print("Chargement de StarCreator_Database.csv...")
    df_stars = charger_base_etoiles()
    print(f"{len(df_stars)} étoiles chargées.\n")

    # 1. Test CHALLENGE
    print("=== 1. CHALLENGE (Niveau 3) ===")
    challenge_json, etoile_active = genere_challenge(
        df_stars, action="challenge", niveau_joueur=3
    )
    print(challenge_json, "\n")

    # 2. Test INDICE sur cette même étoile (avec l'essai actuel du joueur)
    print("=== 2. INDICE 1/3 SUR L'ÉTOILE ACTIVE ===")
    essai_simule = {
        "masse_solaire": 0.4,
        "metallicite": "Pop II (Pauvre)",
        "rotation": "Rapide",
        "spectre_thermique": "Rouge",
    }
    indice_json = genere_challenge(
        df_stars,
        action="indice",
        niveau_joueur=3,
        etoile_cible=etoile_active,
        numero_indice=1,
        essai_joueur=essai_simule,
    )
    print(indice_json, "\n")

    # 3. Test QUIZZ (5 questions niveau 6)
    print("=== 3. QUIZZ (5 questions, Niveau 6) ===")
    quizz_json = genere_challenge(
        df_stars, action="quizz", niveau_joueur=6, nb_questions=5
    )
    print(quizz_json)