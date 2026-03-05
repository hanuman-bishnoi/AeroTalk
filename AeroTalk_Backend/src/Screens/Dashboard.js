import React, { useState } from 'react';
import { 
  StyleSheet, Text, View, ScrollView, TextInput, 
  TouchableOpacity, ActivityIndicator, Alert 
} from 'react-native';
import { Picker } from '@react-native-picker/picker'; // Install this: expo install @react-native-picker/picker

export default function AeroTalkApp() {
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState(null);

  // Input States
  const [aircraft, setAircraft] = useState("A320-200");
  const [duration, setDuration] = useState("2.5");
  const [distance, setDistance] = useState("850");
  const [age, setAge] = useState("10");
  
const API_URL = "http://192.168.1.6:8000/predict-consumables/";
  const calculateMaintenance = async () => {
    setLoading(true);
    try {
      const response = await fetch(
        `${API_URL}?aircraft=${aircraft}&duration=${duration}&distance=${distance}&age=${age}`,
        { method: 'POST' }
      );
      const json = await response.json();
      setReport(json.service_checklist);
    } catch (error) {
      Alert.alert("Connection Error", "Laptop IP check karein aur Uvicorn restart karein.");
    } finally {
      setLoading(false);
    }
  };

  const StatusCard = ({ title, value, remark, color }) => (
    <View style={[styles.card, { borderLeftColor: color }]}>
      <Text style={styles.cardTitle}>{title}</Text>
      <Text style={styles.cardValue}>{value}</Text>
      <Text style={[styles.remark, { color: color }]}>{remark}</Text>
    </View>
  );

  return (
    <ScrollView style={styles.container}>
      <Text style={styles.header}>AeroTalk Ground Maintenance</Text>
      
      {/* --- INPUT SECTION --- */}
      <View style={styles.inputSection}>
        <Text style={styles.label}>Select Aircraft</Text>
        <View style={styles.pickerContainer}>
          <Picker
            selectedValue={aircraft}
            onValueChange={(itemValue) => setAircraft(itemValue)}
          >
            <Picker.Item label="Airbus A320-200" value="A320-200" />
            <Picker.Item label="Boeing 737-800" value="B737-800" />
            <Picker.Item label="ATR 72-600" value="ATR72-600" />
            <Picker.Item label="Embraer 175" value="Embraer 175" />
          </Picker>
        </View>

        <View style={styles.row}>
          <View style={{ flex: 1, marginRight: 10 }}>
            <Text style={styles.label}>Duration (Hrs)</Text>
            <TextInput style={styles.input} keyboardType="numeric" value={duration} onChangeText={setDuration} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>Age (Years)</Text>
            <TextInput style={styles.input} keyboardType="numeric" value={age} onChangeText={setAge} />
          </View>
        </View>
      </View>

      <TouchableOpacity style={styles.btn} onPress={calculateMaintenance}>
        {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>CALCULATE CONSUMABLES</Text>}
      </TouchableOpacity>

      {/* --- RESULTS SECTION --- */}
      {report && (
        <View style={styles.results}>
          <StatusCard title="Fuel Burn Prediction" value={report.fuel.quantity} remark={report.fuel.remark} color="#2ecc71" />
          <StatusCard title="Hydraulic Pressure" value={report.hydraulic.pressure} remark={report.hydraulic.remark} color={report.hydraulic.remark === "STABLE" ? "#2ecc71" : "#e74c3c"} />
          <StatusCard title="Engine Oil" value={report.engine_oil.level} remark={`Add ${report.engine_oil.liters_needed}L`} color="#f39c12" />
          <StatusCard title="Oxygen Level" value={report.oxygen.quantity} remark={report.oxygen.remark} color="#3498db" />
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f5f6fa', padding: 20 },
  header: { fontSize: 24, fontWeight: 'bold', color: '#2f3640', marginTop: 40, marginBottom: 20 },
  inputSection: { backgroundColor: '#fff', padding: 15, borderRadius: 10, marginBottom: 20, elevation: 2 },
  label: { fontSize: 12, color: '#7f8c8d', marginBottom: 5, fontWeight: 'bold' },
  input: { borderBottomWidth: 1, borderBottomColor: '#dcdde1', paddingVertical: 5, fontSize: 16, marginBottom: 15 },
  pickerContainer: { borderBottomWidth: 1, borderBottomColor: '#dcdde1', marginBottom: 15 },
  row: { flexDirection: 'row' },
  btn: { backgroundColor: '#2f3640', padding: 15, borderRadius: 8, alignItems: 'center' },
  btnText: { color: '#fff', fontWeight: 'bold' },
  results: { marginTop: 25 },
  card: { backgroundColor: '#fff', padding: 15, borderRadius: 8, marginBottom: 15, borderLeftWidth: 6, elevation: 3 },
  cardTitle: { fontSize: 11, color: '#7f8c8d', fontWeight: 'bold', textTransform: 'uppercase' },
  cardValue: { fontSize: 22, fontWeight: 'bold', marginVertical: 4 },
  remark: { fontSize: 12, fontWeight: 'bold' }
});