import pandas as pd
import joblib
import os
from sklearn.metrics import r2_score, mean_absolute_error

def evaluate_models():
    data_path = r"D:\py\AeroTalk_Backend\data\sample\aerotalk_flight_data1.csv"
    model_dir = r"D:\py\AeroTalk_Backend\models"
    
    # 1. Load and Clean Data (Standard AeroTalk Cleaning)
    df = pd.read_csv(data_path, on_bad_lines='skip')
    numeric_cols = ['Fuel_Burn_KG', 'Hyd_Press_PSI', 'Oil_Qty_Pct', 'Water_Liters', 'Waste_Liters']
    for col in numeric_cols:
        df[col] = pd.to_numeric(df[col], errors='coerce')
    df = df.dropna(subset=numeric_cols)

    # 2. Map Constants & Encode
    le = joblib.load(os.path.join(model_dir, "aircraft_encoder.pkl"))
    df['Aircraft_Enc'] = le.transform(df['Aircraft'])
    df['SFC_Base'] = df['Aircraft'].map({'A320-200': 2400, 'B737-800': 2460, 'ATR72-600': 762, 'Embraer 175': 1450})

    # 3. Define Features and Targets
    X = df[['Aircraft_Enc', 'SFC_Base', 'Age_Yrs', 'Distance_NM', 'Duration_Hrs', 'Weather_Idx']]
    targets = {
        "Fuel Burn": ("fuel_model.pkl", "Fuel_Burn_KG", "KG"),
        "Hydraulics": ("hyd_model.pkl", "Hyd_Press_PSI", "PSI"),
        "Water": ("water_model.pkl", "Water_Liters", "L"),
        "Waste": ("waste_model.pkl", "Waste_Liters", "L")
    }

    print(f"\n{'Subsystem':<15} | {'R2 Score':<10} | {'Avg Error (MAE)':<15}")
    print("-" * 45)

    # 4. Evaluation Loop
    for label, (file, col, unit) in targets.items():
        model = joblib.load(os.path.join(model_dir, file))
        y_true = df[col]
        y_pred = model.predict(X)
        
        r2 = r2_score(y_true, y_pred)
        mae = mean_absolute_error(y_true, y_pred)
        
        print(f"{label:<15} | {r2: <10.4f} | {mae: <10.2f} {unit}")

if __name__ == "__main__":
    evaluate_models()