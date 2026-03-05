import pandas as pd
import numpy as np
import warnings
import os

# 1. Suppress overflow warnings for clean output [cite: 1941]
warnings.simplefilter(action='ignore', category=RuntimeWarning)

# 2. Setup RELIABLE Paths (Absolute Paths) [cite: 1752]
# This ensures it works regardless of where you run the terminal from
base_path = r"D:\py\AeroTalk_Backend"
data_in_path = os.path.join(base_path, "data", "sample")
data_out_path = os.path.join(base_path, "data", "sample", "processed_health_data.csv")

# Ensure the output directory exists
os.makedirs(os.path.dirname(data_out_path), exist_ok=True)

# 3. Load the 2day sample files [cite: 1754, 1756, 1759]
print("--- Loading Raw Data ---")
flight_dict = pd.read_pickle(os.path.join(data_in_path, "flight_data.pkl"))
header_df = pd.read_csv(os.path.join(data_in_path, "flight_header.csv"))

processed_rows = []

# 4. Process each flight in the sample [cite: 1891, 1920]
print(f"Processing {len(flight_dict)} flights...")
for flight_id, array in flight_dict.items():
    clean_arr = array.astype('float64') # Safe for computation [cite: 1943]
    
    # Calculate aggregate features (Aviation Proxies) [cite: 1895, 1896]
    features = [flight_id]
    features.extend(np.nanmean(clean_arr, axis=0)) # Average behavior
    features.extend(np.nanmax(clean_arr, axis=0))  # Peak stress/Exceedances
    
    processed_rows.append(features)

# 5. Create Feature Table [cite: 1907]
cols = ['flight_id'] + [f's{i}_avg' for i in range(array.shape[1])] + \
                       [f's{i}_max' for i in range(array.shape[1])]
df_features = pd.DataFrame(processed_rows, columns=cols)

# 6. Merge with Header using 'Master Index' [cite: 1915]
# Your terminal output showed 'Master Index' as the key column
final_dataset = df_features.merge(header_df, left_on='flight_id', right_on='Master Index', how='left')

# 7. Save Final ML-Ready CSV [cite: 1956]
final_dataset.to_csv(data_out_path, index=False)
print(f"✅ SUCCESS: Dataset created at {data_out_path}")
print(f"Total Features: {final_dataset.shape[1]}")