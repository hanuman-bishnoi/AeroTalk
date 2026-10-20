import os

import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import RandomForestRegressor
from sklearn.ensemble import GradientBoostingRegressor
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import LabelEncoder
from sklearn.preprocessing import OneHotEncoder


BASE_PATH = r"D:\py\AeroTalk_Backend"
DATA_PATH = os.path.join(BASE_PATH, "data", "sample", "aerotalk_flight_data1.csv")
MODEL_DIR = os.path.join(BASE_PATH, "models")
FEATURE_COLUMNS = [
    "Aircraft",
    "Route",
    "SFC_Base",
    "Age_Yrs",
    "Distance_NM",
    "Duration_Hrs",
    "Weather_Idx",
]

CATEGORICAL_FEATURES = ["Aircraft", "Route"]
NUMERIC_FEATURES = ["SFC_Base", "Age_Yrs", "Distance_NM", "Duration_Hrs", "Weather_Idx"]

AIRCRAFT_SPECS = {
    "A320-200": {
        "sfc": 2400,
        "water_cap": 200,
        "waste_cap": 170,
        "eng_oil_cap": 20,
        "apu_oil_cap": 6,
        "idg_oil_cap": 4,
        "oxy_cap": 50,
    },
    "B737-800": {
        "sfc": 2460,
        "water_cap": 227,
        "waste_cap": 227,
        "eng_oil_cap": 25,
        "apu_oil_cap": 7,
        "idg_oil_cap": 5,
        "oxy_cap": 55,
    },
    "ATR72-600": {
        "sfc": 762,
        "water_cap": 15,
        "waste_cap": 50,
        "eng_oil_cap": 6,
        "apu_oil_cap": 2,
        "idg_oil_cap": 2,
        "oxy_cap": 15,
    },
    "Embraer 175": {
        "sfc": 1450,
        "water_cap": 110,
        "waste_cap": 95,
        "eng_oil_cap": 12,
        "apu_oil_cap": 4,
        "idg_oil_cap": 3,
        "oxy_cap": 30,
    },
}

TARGET_SPECS = {
    "fuel": {
        "label": "Fuel Burn",
        "target_column": "Fuel_Burn_KG",
        "unit": "KG",
        "model_file": "fuel_model.pkl",
        "model_kind": "rf",
    },
    "hyd": {
        "label": "Hydraulics",
        "target_column": "Hyd_Press_PSI",
        "unit": "PSI",
        "model_file": "hyd_model.pkl",
        "model_kind": "gbr_robust",
    },
    "eng_oil": {
        "label": "Engine Oil",
        "target_column": "Eng_Oil_QT",
        "unit": "QT",
        "model_file": "eng_oil_model.pkl",
        "model_kind": "rf",
    },
    "apu_oil": {
        "label": "APU Oil",
        "target_column": "APU_Oil_QT",
        "unit": "QT",
        "model_file": "apu_oil_model.pkl",
        "model_kind": "rf",
    },
    "idg_oil": {
        "label": "IDG Oil",
        "target_column": "IDG_Oil_QT",
        "unit": "QT",
        "model_file": "idg_oil_model.pkl",
        "model_kind": "rf",
    },
    "oxygen": {
        "label": "Oxygen",
        "target_column": "Oxygen_PSI",
        "unit": "PSI",
        "model_file": "oxygen_model.pkl",
        "model_kind": "rf",
    },
    "water": {
        "label": "Water",
        "target_column": "Water_Liters",
        "unit": "L",
        "model_file": "water_model.pkl",
        "model_kind": "gbr_robust",
    },
    "waste": {
        "label": "Waste",
        "target_column": "Waste_Liters",
        "unit": "L",
        "model_file": "waste_model.pkl",
        "model_kind": "gbr_robust",
    },
}


def build_aircraft_encoder() -> LabelEncoder:
    encoder = LabelEncoder()
    encoder.fit(sorted(AIRCRAFT_SPECS))
    return encoder


def build_regressor(target_name: str):
    spec = TARGET_SPECS[target_name]
    model_kind = spec.get("model_kind", "rf")

    if model_kind == "gbr_robust":
        estimator = GradientBoostingRegressor(
            loss="absolute_error",
            learning_rate=0.05,
            n_estimators=300,
            max_depth=3,
            random_state=42,
        )
    else:
        estimator = RandomForestRegressor(
            n_estimators=200,
            min_samples_leaf=2,
            random_state=42,
            n_jobs=-1,
        )

    preprocessor = ColumnTransformer(
        transformers=[
            ("cat", OneHotEncoder(handle_unknown="ignore"), CATEGORICAL_FEATURES),
            ("num", "passthrough", NUMERIC_FEATURES),
        ]
    )
    return Pipeline([("preprocessor", preprocessor), ("model", estimator)])


def load_training_frame() -> tuple[pd.DataFrame, LabelEncoder]:
    df = pd.read_csv(DATA_PATH, on_bad_lines="skip")
    numeric_targets = ["Fuel_Burn_KG", "Hyd_Press_PSI", "Oil_Qty_Pct", "Water_Liters", "Waste_Liters"]

    for col in numeric_targets:
        df[col] = pd.to_numeric(df[col], errors="coerce")

    df = df.dropna(subset=numeric_targets).copy()
    df = df[df["Aircraft"].isin(AIRCRAFT_SPECS)].copy()

    encoder = build_aircraft_encoder()
    df["Aircraft_Enc"] = encoder.transform(df["Aircraft"])
    df["SFC_Base"] = df["Aircraft"].map(lambda aircraft: AIRCRAFT_SPECS[aircraft]["sfc"])

    df["Eng_Oil_QT"] = df.apply(
        lambda row: ((row["Oil_Qty_Pct"] / 100) * AIRCRAFT_SPECS[row["Aircraft"]]["eng_oil_cap"]) * 1.05669,
        axis=1,
    )
    df["APU_Oil_QT"] = df["Eng_Oil_QT"] * 0.3
    df["IDG_Oil_QT"] = df["Eng_Oil_QT"] * 0.2
    df["Oxygen_PSI"] = df["Duration_Hrs"].apply(lambda duration: max(800, 2000 - (duration * 85)))

    return df.reset_index(drop=True), encoder


def format_metrics_table(metrics_df: pd.DataFrame) -> str:
    lines = [
        f"{'Subsystem':<15} | {'R2 Score':<10} | {'MAE':<12} | {'Test Rows':<9}",
        "-" * 58,
    ]
    for row in metrics_df.itertuples(index=False):
        lines.append(
            f"{row.label:<15} | {row.r2_score:<10.4f} | {row.mae:<8.2f} {row.unit:<3} | {row.test_rows:<9}"
        )
    return "\n".join(lines)


def format_metrics_markdown(metrics_df: pd.DataFrame) -> str:
    lines = [
        "| Model | R2 | MAE | Unit |",
        "| --- | ---: | ---: | --- |",
    ]
    for row in metrics_df.itertuples(index=False):
        lines.append(f"| {row.label} | {row.r2_score:.4f} | {row.mae:.2f} | {row.unit} |")
    return "\n".join(lines)
