import joblib
import pandas as pd
import os

# 1. Setup Paths
MODEL_DIR = r"D:\py\AeroTalk_Backend\models"

def run_inference_test():
    # Load Encoder and a few sample models
    try:
        le = joblib.load(os.path.join(MODEL_DIR, "aircraft_encoder.pkl"))
        fuel_mod = joblib.load(os.path.join(MODEL_DIR, "fuel_model.pkl"))
        hyd_mod = joblib.load(os.path.join(MODEL_DIR, "hyd_model.pkl"))
        oxy_mod = joblib.load(os.path.join(MODEL_DIR, "oxygen_model.pkl"))
    except Exception as e:
        print(f"Error loading models: {e}")
        return

    # 2. Define a Test Case (e.g., A320, 10 years old, 2.5 hour flight)
    # Features: [Aircraft_Enc, SFC_Base, Age_Yrs, Distance_NM, Duration_Hrs, Weather_Idx]
    aircraft_name = "A320-200"
    ac_enc = le.transform([aircraft_name])[0]
    
    test_input = pd.DataFrame([[
        ac_enc, 2400, 10, 800, 2.5, 0.4
    ]], columns=['Aircraft_Enc', 'SFC_Base', 'Age_Yrs', 'Distance_NM', 'Duration_Hrs', 'Weather_Idx'])

    # 3. Predict
    fuel_val = fuel_mod.predict(test_input)[0]
    hyd_val = hyd_mod.predict(test_input)[0]
    oxy_val = oxy_mod.predict(test_input)[0]

    print(f"--- Inference Test for {aircraft_name} ---")
    print(f"Predicted Fuel Burn: {fuel_val:.2f} KG")
    print(f"Predicted Hyd Pressure: {hyd_val:.0f} PSI")
    print(f"Predicted Oxygen Remaining: {oxy_val:.2f} L")
    print("---------------------------------------")

if __name__ == "__main__":
    run_inference_test()