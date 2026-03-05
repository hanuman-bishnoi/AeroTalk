import pandas as pd
import numpy as np
import joblib
from sklearn.ensemble import RandomForestRegressor
from sklearn.preprocessing import LabelEncoder
import os

# ==========================================
# 1. RESEARCH-BASED CAPACITIES (From Table 1 & 2)
# ==========================================
AIRCRAFT_SPECS = {
    "A320-200":   {"sfc": 2400, "water_cap": 200, "waste_cap": 170, "eng_oil_cap": 20, "apu_oil_cap": 6, "idg_oil_cap": 4, "oxy_cap": 50},
    "B737-800":   {"sfc": 2460, "water_cap": 227, "waste_cap": 227, "eng_oil_cap": 25, "apu_oil_cap": 7, "idg_oil_cap": 5, "oxy_cap": 55},
    "ATR72-600":  {"sfc": 762,  "water_cap": 15,  "waste_cap": 50,  "eng_oil_cap": 6,  "apu_oil_cap": 2, "idg_oil_cap": 2, "oxy_cap": 15},
    "Embraer 175":{"sfc": 1450, "water_cap": 110, "waste_cap": 95,  "eng_oil_cap": 12, "apu_oil_cap": 4, "idg_oil_cap": 3, "oxy_cap": 30}
}

def train_aerotalk_system():
    # 2. SETUP PATHS
    base_path = r"D:\py\AeroTalk_Backend"
    data_path = os.path.join(base_path, "data", "sample", "aerotalk_flight_data1.csv")
    model_dir = os.path.join(base_path, "models")
    os.makedirs(model_dir, exist_ok=True)

    # 3. LOAD & STRICT CLEANING
    # Load and skip the line 8 error
    df = pd.read_csv(data_path, on_bad_lines='skip')
    
    # List of all target columns we need to be numeric
    numeric_targets = ['Fuel_Burn_KG', 'Hyd_Press_PSI', 'Oil_Qty_Pct', 'Water_Liters', 'Waste_Liters']
    
    # FORCE NUMERIC: This converts 'WARNING...' strings to NaN so we can drop them
    for col in numeric_targets:
        df[col] = pd.to_numeric(df[col], errors='coerce')
    
    # Drop rows that had warning strings instead of numbers
    df = df.dropna(subset=numeric_targets)
    print(f"Cleaned Data: {len(df)} flights ready for training.")

    # 4. DATA ENRICHMENT (Adding missing Subsystems from Research)
    print("Synthesizing Subsystem Telemetry (APU, IDG, Oxygen)...")
    
    # Mapping baselines for the model to learn
    df['SFC_Base'] = df['Aircraft'].map(lambda x: AIRCRAFT_SPECS.get(x, AIRCRAFT_SPECS['A320-200'])['sfc'])
    
    # Engine Oil Liters (based on aircraft cap)
    df['Eng_Oil_Liters'] = df.apply(lambda r: (r['Oil_Qty_Pct']/100) * AIRCRAFT_SPECS[r['Aircraft']]['eng_oil_cap'], axis=1)
    # Oxygen (Consumption logic from Research Sec 4.3)
    df['Oxygen_Liters'] = df['Duration_Hrs'].apply(lambda x: max(5, 50 - (x * 2.1)))
    # APU/IDG (Specific to your project requirements)
    df['APU_Oil_Liters'] = df['Eng_Oil_Liters'] * 0.3
    df['IDG_Oil_Liters'] = df['Eng_Oil_Liters'] * 0.2

    # 5. ENCODING
    le = LabelEncoder()
    df['Aircraft_Enc'] = le.fit_transform(df['Aircraft'])
    joblib.dump(le, os.path.join(model_dir, 'aircraft_encoder.pkl'))

    # Features: Aircraft Identity, Age, SFC, Distance, Duration, Weather
    X = df[['Aircraft_Enc', 'SFC_Base', 'Age_Yrs', 'Distance_NM', 'Duration_Hrs', 'Weather_Idx']]

    # 6. TARGET MODELS (The 8 Expert Predictors)
    targets = {
        "fuel": "Fuel_Burn_KG",
        "hyd": "Hyd_Press_PSI",
        "eng_oil": "Eng_Oil_Liters",
        "apu_oil": "APU_Oil_Liters",
        "idg_oil": "IDG_Oil_Liters",
        "oxygen": "Oxygen_Liters",
        "water": "Water_Liters",
        "waste": "Waste_Liters"
    }

    # 7. TRAINING LOOP
    for name, col in targets.items():
        print(f"Training Expert Model: {name.upper()}...")
        model = RandomForestRegressor(n_estimators=100, random_state=42)
        model.fit(X, df[col])
        joblib.dump(model, os.path.join(model_dir, f'{name}_model.pkl'))

    print(f"\n✅ SUCCESS: All 8 models saved in {model_dir}")

if __name__ == "__main__":
    train_aerotalk_system()