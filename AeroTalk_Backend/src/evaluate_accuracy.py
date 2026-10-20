import os
import pandas as pd
from sklearn.metrics import mean_absolute_error, r2_score
from sklearn.model_selection import train_test_split

from model_pipeline import (
    FEATURE_COLUMNS,
    MODEL_DIR,
    TARGET_SPECS,
    format_metrics_markdown,
    build_regressor,
    format_metrics_table,
    load_training_frame,
)

def evaluate_models():
    metrics_path = os.path.join(MODEL_DIR, "model_metrics.csv")
    if os.path.exists(metrics_path):
        metrics_df = pd.read_csv(metrics_path)
        print("Saved Holdout Metrics")
        print(format_metrics_table(metrics_df))
        print("\nMarkdown Table")
        print(format_metrics_markdown(metrics_df))
        return metrics_df

    df, _ = load_training_frame()
    X = df[FEATURE_COLUMNS]
    train_idx, test_idx = train_test_split(
        df.index,
        test_size=0.2,
        random_state=42,
        stratify=df["Aircraft"],
    )

    metrics_rows = []
    for name, spec in TARGET_SPECS.items():
        model = build_regressor(name)
        target = df[spec["target_column"]]
        model.fit(X.loc[train_idx], target.loc[train_idx])
        pred = model.predict(X.loc[test_idx])
        metrics_rows.append(
            {
                "name": name,
                "label": spec["label"],
                "unit": spec["unit"],
                "r2_score": r2_score(target.loc[test_idx], pred),
                "mae": mean_absolute_error(target.loc[test_idx], pred),
                "train_rows": len(train_idx),
                "test_rows": len(test_idx),
                "target_column": spec["target_column"],
            }
        )

    metrics_df = pd.DataFrame(metrics_rows).sort_values("label").reset_index(drop=True)
    metrics_df.to_csv(metrics_path, index=False)
    metrics_df.to_json(os.path.join(MODEL_DIR, "model_metrics.json"), orient="records", indent=2)

    print("Computed Holdout Metrics")
    print(format_metrics_table(metrics_df))
    print("\nMarkdown Table")
    print(format_metrics_markdown(metrics_df))
    return metrics_df

if __name__ == "__main__":
    evaluate_models()