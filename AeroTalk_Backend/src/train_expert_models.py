import joblib
import pandas as pd
import os
from sklearn.metrics import mean_absolute_error, r2_score
from sklearn.model_selection import train_test_split

from model_pipeline import (
    FEATURE_COLUMNS,
    MODEL_DIR,
    TARGET_SPECS,
    build_regressor,
    format_metrics_table,
    load_training_frame,
)

def train_aerotalk_system():
    os.makedirs(MODEL_DIR, exist_ok=True)

    df, encoder = load_training_frame()
    print(f"Cleaned Data: {len(df)} flights ready for training.")

    X = df[FEATURE_COLUMNS]
    train_idx, test_idx = train_test_split(
        df.index,
        test_size=0.2,
        random_state=42,
        stratify=df["Aircraft"],
    )

    metrics_rows = []
    for name, spec in TARGET_SPECS.items():
        print(f"Training Expert Model: {name.upper()}...")
        target = df[spec["target_column"]]

        holdout_model = build_regressor(name)
        holdout_model.fit(X.loc[train_idx], target.loc[train_idx])
        holdout_pred = holdout_model.predict(X.loc[test_idx])

        metrics_rows.append(
            {
                "name": name,
                "label": spec["label"],
                "unit": spec["unit"],
                "r2_score": r2_score(target.loc[test_idx], holdout_pred),
                "mae": mean_absolute_error(target.loc[test_idx], holdout_pred),
                "train_rows": len(train_idx),
                "test_rows": len(test_idx),
                "target_column": spec["target_column"],
            }
        )

        production_model = build_regressor(name)
        production_model.fit(X, target)
        joblib.dump(production_model, os.path.join(MODEL_DIR, spec["model_file"]))

    joblib.dump(encoder, os.path.join(MODEL_DIR, "aircraft_encoder.pkl"))

    metrics_df = pd.DataFrame(metrics_rows).sort_values("label").reset_index(drop=True)
    metrics_df.to_csv(os.path.join(MODEL_DIR, "model_metrics.csv"), index=False)
    metrics_df.to_json(os.path.join(MODEL_DIR, "model_metrics.json"), orient="records", indent=2)

    print("\nHoldout Metrics")
    print(format_metrics_table(metrics_df))
    print(f"\nSaved models and metrics in {MODEL_DIR}")

if __name__ == "__main__":
    train_aerotalk_system()