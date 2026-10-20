import React, { useState, useEffect, useCallback } from 'react';
import { 
  StyleSheet, Text, View, ScrollView, TextInput, 
  TouchableOpacity, ActivityIndicator, Alert, Modal,
  Dimensions, BackHandler
} from 'react-native';
import { Picker } from '@react-native-picker/picker';
import { Stack } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';

const { width } = Dimensions.get('window');

// ==========================================
// TYPE DEFINITIONS
// ==========================================

interface User {
  employee_id: string;
  name: string;
  email: string;
  role: 'engineer' | 'manager';
  assigned_airport: string;
}

interface Session {
  token: string;
  user: User;
  active_airport: string;
  airport_name: string;
}

interface FlightInfo {
  route: string;
  distance_nm: number;
  duration_hrs: number;
  aircraft: string;
}

interface PresentData {
  fuel: number;
  oil: number;
  hydraulic_psi?: number;
  oxygen_psi?: number;
  apu_qt?: number;
  idg_qt?: number;
  water: number;
  waste: number;
}

interface ServiceReport {
  fuel?: { quantity_kg?: number; quantity?: number; remark: string };
  engine_oil?: { level: string; qt_needed?: number; liters_needed?: number; remark: string };
  hydraulic?: { quantity_qt?: number; pressure?: number; remark: string };
  oxygen?: { pressure_psi?: number; quantity?: number; remark: string };
  apu_idg_oil?: { apu_qt?: number; idg_qt?: number; apu_liters?: number; remark: string };
  water_waste?: { water_needed: number; waste_percent: string; remark: string };
}

interface AircraftData {
  tail_number: string;
  model_type: string;
  age: number;
  sfc_base: number;
  status: string;
  red_alert?: boolean;
}

interface QueueItem {
  tail_number: string;
  status: string;
  priority: number;
  aircraft_details?: {
    model_type: string;
    age: number;
    red_alert: boolean;
  };
}

interface MaintenanceLog {
  _id: string;
  tail_number: string;
  airport_code: string;
  engineer_id: string;
  engineer_name?: string;
  shift?: string;
  timestamp: string;
  digital_signature: string;
  oil_topped_up: boolean;
  service_details?: {
    fuel?: { quantity_kg?: number; quantity?: number; remark: string };
    engine_oil?: { level: string; qt_needed?: number; liters_needed?: number; remark: string };
    hydraulic?: { quantity_qt?: number; pressure?: number; remark: string };
    oxygen?: { pressure_psi?: number; quantity?: number; remark: string };
    apu_idg_oil?: { apu_qt?: number; idg_qt?: number; apu_liters?: number; remark: string };
    water_waste?: { water_needed: number; waste_percent: string; remark: string };
  };
  // Approval fields
  approval_status: 'pending' | 'approved' | 'rejected';
  approved_by?: string;
  approval_timestamp?: string;
  approval_remarks?: string;
}

interface EngineerPerformance {
  _id: string;
  total_services: number;
  approved: number;
  rejected: number;
  pending: number;
  approval_rate: number;
  oil_compliance_pct: number;
}

interface AlertNotification {
  _id: string;
  alert_type: string;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  message: string;
  airport_code: string;
  created_at: string;
  read: boolean;
}

interface TimelineEntry {
  _id: string;
  timestamp: string;
  airport_code: string;
  engineer_id: string;
  engineer_name: string;
  shift: string;
  approval_status: string;
  oil_topped_up: boolean;
  digital_signature: string;
  consumables_summary: {
    fuel: number;
    oil: number;
    hydraulic: number;
    oxygen: number;
    water: number;
  };
}

interface TimelineData {
  tail_number: string;
  total_services: number;
  airports_visited: string[];
  unique_engineers: number;
  oil_compliance_rate: number;
  timeline: TimelineEntry[];
}

interface Stats {
  services_today: number;
  queue_pending: number;
  queue_in_progress: number;
  red_alerts: number;
  total_aircraft: number;
  pending_approvals?: number;
}

type AppScreen = 'login' | 'register' | 'airport-select' | 'dashboard';
type DashTab = 'home' | 'lookup' | 'queue' | 'logs' | 'approvals' | 'analytics' | 'alerts' | 'profile';

// ==========================================
// MAIN APP COMPONENT
// ==========================================

export default function AeroTalkEnterprise() {
  // App State
  const [screen, setScreen] = useState<AppScreen>('login');
  const [screenHistory, setScreenHistory] = useState<AppScreen[]>([]);
  const [loading, setLoading] = useState(true);
  const [apiLoading, setApiLoading] = useState(false);

  // Navigation functions
  const navigateTo = useCallback((newScreen: AppScreen) => {
    setScreenHistory(prev => [...prev, screen]);
    setScreen(newScreen);
  }, [screen]);

  const goBack = useCallback(() => {
    if (screenHistory.length > 0) {
      const prevScreen = screenHistory[screenHistory.length - 1];
      setScreenHistory(prev => prev.slice(0, -1));
      setScreen(prevScreen);
      return true;
    }
    return false;
  }, [screenHistory]);

  // Hardware back button handler
  useEffect(() => {
    const backHandler = BackHandler.addEventListener('hardwareBackPress', () => {
      if (screen === 'login') {
        return false; // Let system handle exit
      }
      if (screen === 'dashboard') {
        Alert.alert(
          'Exit App',
          'Are you sure you want to exit?',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Exit', onPress: () => BackHandler.exitApp() }
          ]
        );
        return true;
      }
      return goBack();
    });
    return () => backHandler.remove();
  }, [screen, goBack]);
  
  // Session State
  const [session, setSession] = useState<Session | null>(null);
  const [activeTab, setActiveTab] = useState<DashTab>('home');
  
  // Login/Register State
  const [employeeId, setEmployeeId] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [regRole, setRegRole] = useState<'engineer' | 'manager'>('engineer');
  const [regAirport, setRegAirport] = useState('BOM');
  
  // Airport Selection
  const [selectedAirport, setSelectedAirport] = useState('BOM');
  const [airports, setAirports] = useState<{code: string; name: string}[]>([]);
  
  // Dashboard State
  const [stats, setStats] = useState<Stats | null>(null);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [logs, setLogs] = useState<MaintenanceLog[]>([]);
  
  // Approval State (Manager only)
  const [pendingApprovals, setPendingApprovals] = useState<MaintenanceLog[]>([]);
  const [engineerPerformance, setEngineerPerformance] = useState<EngineerPerformance[]>([]);
  const [showApprovalModal, setShowApprovalModal] = useState(false);
  const [selectedLog, setSelectedLog] = useState<MaintenanceLog | null>(null);
  const [approvalRemarks, setApprovalRemarks] = useState('');
  const [showLogDetailModal, setShowLogDetailModal] = useState(false);
  const [selectedLogForDetail, setSelectedLogForDetail] = useState<MaintenanceLog | null>(null);
  
  // Analytics Dashboard State
  const [analyticsData, setAnalyticsData] = useState<any>(null);
  
  // Alerts State
  const [alerts, setAlerts] = useState<AlertNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  
  // Aircraft Lookup State
  const [tailNumber, setTailNumber] = useState('');
  const [tailSuggestions, setTailSuggestions] = useState<{tail_number: string; model_type: string; status: string}[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [aircraftData, setAircraftData] = useState<AircraftData | null>(null);
  const [showRegisterForm, setShowRegisterForm] = useState(false);
  const [redAlert, setRedAlert] = useState(false);
  const [timelineData, setTimelineData] = useState<TimelineData | null>(null);
  const [showTimeline, setShowTimeline] = useState(false);
  
  // Service State
  const [report, setReport] = useState<ServiceReport | null>(null);
  const [flightInfo, setFlightInfo] = useState<FlightInfo | null>(null);
  const [presentData, setPresentData] = useState<PresentData | null>(null);
  const [aircraft, setAircraft] = useState('A320-200');
  const [origin, setOrigin] = useState('BOM');
  const [destination, setDestination] = useState('DEL');
  const [age, setAge] = useState('12');
  
  // Sign-off State
  const [oilToppedUp, setOilToppedUp] = useState(false);
  const [showSignOffModal, setShowSignOffModal] = useState(false);
  const [signOffResult, setSignOffResult] = useState<{signature: string; log_id: string} | null>(null);
  
  // Registration form state
  const [regModel, setRegModel] = useState('A320-200');
  const [regAge, setRegAge] = useState('');
  const [regSfc, setRegSfc] = useState('');

  const API_BASE = 'http://10.135.164.188:8000';

  // ==========================================
  // INITIALIZATION
  // ==========================================

  useEffect(() => {
    checkExistingSession();
    fetchAirports();
  }, []);

  // Load dashboard data when screen changes to dashboard
  useEffect(() => {
    if (screen === 'dashboard' && session) {
      loadDashboardData(session.active_airport);
      // Also load manager-specific data if applicable
      if (session.user.role === 'manager') {
        loadPendingApprovals();
        loadEngineerPerformance();
      }
    }
  }, [screen, session?.active_airport]);

  const checkExistingSession = async () => {
    try {
      const storedSession = await AsyncStorage.getItem('aerotalk_session');
      if (storedSession) {
        const parsed = JSON.parse(storedSession);
        // Validate token with backend
        const response = await fetch(`${API_BASE}/auth/me`, {
          headers: { 'Authorization': `Bearer ${parsed.token}` }
        });
        if (response.ok) {
          const data = await response.json();
          setSession({
            ...parsed,
            user: data.user,
            active_airport: data.session.active_airport
          });
          setScreen('dashboard');
        } else {
          await AsyncStorage.removeItem('aerotalk_session');
        }
      }
    } catch (error) {
      console.log('No valid session');
    } finally {
      setLoading(false);
    }
  };

  const fetchAirports = async () => {
    try {
      const response = await fetch(`${API_BASE}/airports`);
      const data = await response.json();
      setAirports(data.airports);
    } catch (error) {
      setAirports([
        { code: 'BOM', name: 'Mumbai' },
        { code: 'DEL', name: 'Delhi' },
        { code: 'BLR', name: 'Bangalore' },
        { code: 'HYD', name: 'Hyderabad' },
        { code: 'MAA', name: 'Chennai' },
        { code: 'CCU', name: 'Kolkata' }
      ]);
    }
  };

  // ==========================================
  // AUTH FUNCTIONS
  // ==========================================

  const handleLogin = async () => {
    if (!employeeId.trim() || !password.trim()) {
      Alert.alert('Error', 'Enter Employee ID and Password');
      return;
    }
    
    setApiLoading(true);
    try {
      const response = await fetch(`${API_BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employee_id: employeeId, password })
      });
      
      const data = await response.json();
      
      if (response.ok && data.success) {
        const newSession: Session = {
          token: data.token,
          user: data.user,
          active_airport: data.user.assigned_airport,
          airport_name: airports.find(a => a.code === data.user.assigned_airport)?.name || data.user.assigned_airport
        };
        
        await AsyncStorage.setItem('aerotalk_session', JSON.stringify(newSession));
        setSession(newSession);
        setSelectedAirport(data.user.assigned_airport);
        setScreen('airport-select');
      } else {
        Alert.alert('Login Failed', data.detail || 'Invalid credentials');
      }
    } catch (error) {
      Alert.alert('Connection Error', 'Cannot connect to server');
    } finally {
      setApiLoading(false);
    }
  };

  const handleRegister = async () => {
    if (!employeeId.trim() || !password.trim() || !name.trim() || !email.trim()) {
      Alert.alert('Error', 'Fill all required fields');
      return;
    }
    
    setApiLoading(true);
    try {
      const response = await fetch(`${API_BASE}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employee_id: employeeId,
          name,
          email,
          password,
          role: regRole,
          assigned_airport: regAirport
        })
      });
      
      const data = await response.json();
      
      if (response.ok && data.success) {
        Alert.alert('Success', 'Registration complete! Please login.');
        setScreen('login');
        setPassword('');
      } else {
        Alert.alert('Registration Failed', data.detail || 'Try again');
      }
    } catch (error) {
      Alert.alert('Error', 'Registration failed');
    } finally {
      setApiLoading(false);
    }
  };

  const handleSetAirport = async () => {
    if (!session) return;
    
    setApiLoading(true);
    try {
      const response = await fetch(`${API_BASE}/auth/set-airport`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.token}`
        },
        body: JSON.stringify({ airport_code: selectedAirport })
      });
      
      const data = await response.json();
      
      if (response.ok && data.success) {
        const updatedSession = {
          ...session,
          active_airport: data.active_airport,
          airport_name: data.airport_name
        };
        await AsyncStorage.setItem('aerotalk_session', JSON.stringify(updatedSession));
        setSession(updatedSession);
        setOrigin(data.active_airport);
        loadDashboardData(data.active_airport);
        setScreen('dashboard');
      }
    } catch (error) {
      Alert.alert('Error', 'Failed to set airport');
    } finally {
      setApiLoading(false);
    }
  };

  const handleLogout = async () => {
    if (session) {
      try {
        await fetch(`${API_BASE}/auth/logout`, {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${session.token}` }
        });
      } catch (error) {}
    }
    
    await AsyncStorage.removeItem('aerotalk_session');
    setSession(null);
    setScreenHistory([]);
    setScreen('login');
    setEmployeeId('');
    setPassword('');
    setReport(null);
    setFlightInfo(null);
    setPresentData(null);
  };

  // ==========================================
  // DASHBOARD DATA
  // ==========================================

  const loadDashboardData = async (airportCode?: string) => {
    if (!session) return;
    const airport = airportCode || session.active_airport;
    
    setApiLoading(true);
    try {
      // Load stats
      const statsRes = await fetch(`${API_BASE}/stats/${airport}`, {
        headers: { 'Authorization': `Bearer ${session.token}` }
      });
      if (statsRes.ok) {
        const statsData = await statsRes.json();
        setStats(statsData.stats);
      }
      
      // Load queue
      const queueRes = await fetch(`${API_BASE}/queue/${airport}?status=pending`, {
        headers: { 'Authorization': `Bearer ${session.token}` }
      });
      if (queueRes.ok) {
        const queueData = await queueRes.json();
        setQueue(queueData.queue);
      }
      
      // Load logs
      const logsRes = await fetch(`${API_BASE}/logs/airport/${airport}`, {
        headers: { 'Authorization': `Bearer ${session.token}` }
      });
      if (logsRes.ok) {
        const logsData = await logsRes.json();
        setLogs(logsData.logs);
      }
      
      // Load unread alert count
      const alertRes = await fetch(`${API_BASE}/alerts/count`, {
        headers: { 'Authorization': `Bearer ${session.token}` }
      });
      if (alertRes.ok) {
        const alertData = await alertRes.json();
        setUnreadCount(alertData.unread_count);
      }
    } catch (error) {
      console.error('Failed to load dashboard data');
    } finally {
      setApiLoading(false);
    }
  };

  // ==========================================
  // APPROVAL FUNCTIONS (Manager Only)
  // ==========================================

  const loadPendingApprovals = async () => {
    if (!session || session.user.role !== 'manager') return;
    
    setApiLoading(true);
    try {
      const response = await fetch(`${API_BASE}/approvals/pending/${session.active_airport}`, {
        headers: { 'Authorization': `Bearer ${session.token}` }
      });
      if (response.ok) {
        const data = await response.json();
        setPendingApprovals(data.pending_logs);
      }
    } catch (error) {
      console.error('Failed to load pending approvals');
    } finally {
      setApiLoading(false);
    }
  };

  const loadEngineerPerformance = async () => {
    if (!session || session.user.role !== 'manager') return;
    
    try {
      const response = await fetch(`${API_BASE}/analytics/engineers/${session.active_airport}?days=7`, {
        headers: { 'Authorization': `Bearer ${session.token}` }
      });
      if (response.ok) {
        const data = await response.json();
        setEngineerPerformance(data.engineers);
      }
    } catch (error) {
      console.error('Failed to load engineer performance');
    }
  };

  const handleApproval = async (logId: string, action: 'approve' | 'reject', remarks?: string) => {
    if (!session) return;
    
    setApiLoading(true);
    try {
      const response = await fetch(`${API_BASE}/approvals/review/${logId}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.token}`
        },
        body: JSON.stringify({
          approved: action === 'approve',
          remarks: remarks || null
        })
      });
      
      if (response.ok) {
        Alert.alert('Success', action === 'approve' ? 'Log approved' : 'Log rejected');
        setShowApprovalModal(false);
        setSelectedLog(null);
        setApprovalRemarks('');
        loadPendingApprovals();
        loadDashboardData();
      } else {
        Alert.alert('Error', 'Failed to process approval');
      }
    } catch (error) {
      Alert.alert('Error', 'Approval failed');
    } finally {
      setApiLoading(false);
    }
  };

  // ==========================================
  // ANALYTICS DASHBOARD
  // ==========================================

  const loadAnalyticsDashboard = async () => {
    if (!session) return;
    
    setApiLoading(true);
    try {
      const response = await fetch(`${API_BASE}/analytics/dashboard`, {
        headers: { 'Authorization': `Bearer ${session.token}` }
      });
      
      if (response.ok) {
        const data = await response.json();
        setAnalyticsData(data);
      }
    } catch (error) {
      console.error('Failed to load analytics');
    } finally {
      setApiLoading(false);
    }
  };

  // ==========================================
  // ALERTS & NOTIFICATIONS
  // ==========================================

  const loadAlerts = async (includeRead: boolean = false) => {
    if (!session) return;
    
    try {
      const response = await fetch(
        `${API_BASE}/alerts?include_read=${includeRead}`,
        { headers: { 'Authorization': `Bearer ${session.token}` } }
      );
      
      if (response.ok) {
        const data = await response.json();
        setAlerts(data.alerts);
        setUnreadCount(data.unread_count);
      }
    } catch (error) {
      console.error('Failed to load alerts');
    }
  };

  const loadUnreadCount = async () => {
    if (!session) return;
    
    try {
      const response = await fetch(`${API_BASE}/alerts/count`, {
        headers: { 'Authorization': `Bearer ${session.token}` }
      });
      
      if (response.ok) {
        const data = await response.json();
        setUnreadCount(data.unread_count);
      }
    } catch (error) {
      console.error('Failed to load alert count');
    }
  };

  const markAlertRead = async (alertId: string) => {
    if (!session) return;
    
    try {
      const response = await fetch(`${API_BASE}/alerts/${encodeURIComponent(alertId)}/read`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${session.token}` }
      });

      if (!response.ok) {
        throw new Error('Mark read failed');
      }

      // Refresh from backend to keep unread counts and list consistent.
      await loadAlerts(false);
    } catch (error) {
      console.error('Failed to mark alert read');
    }
  };

  const markAllAlertsRead = async () => {
    if (!session) return;
    
    try {
      const response = await fetch(`${API_BASE}/alerts/read-all`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${session.token}` }
      });

      if (!response.ok) {
        throw new Error('Mark all read failed');
      }

      await loadAlerts(false);
    } catch (error) {
      console.error('Failed to mark all alerts read');
    }
  };

  const generateSystemAlerts = async () => {
    if (!session) return;
    
    setApiLoading(true);
    try {
      const response = await fetch(`${API_BASE}/alerts/generate`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${session.token}` }
      });
      
      if (response.ok) {
        const data = await response.json();
        if (data.alerts_generated > 0) {
          loadAlerts();
        }
      }
    } catch (error) {
      console.error('Failed to generate alerts');
    } finally {
      setApiLoading(false);
    }
  };

  // ==========================================
  // AIRCRAFT LOOKUP
  // ==========================================

  const fetchSuggestions = async (query: string) => {
    if (query.length < 2) {
      setTailSuggestions([]);
      setShowSuggestions(false);
      return;
    }
    
    try {
      const response = await fetch(`${API_BASE}/aircraft/autocomplete?q=${encodeURIComponent(query)}&limit=8`);
      if (response.ok) {
        const data = await response.json();
        setTailSuggestions(data.suggestions || []);
        setShowSuggestions(data.suggestions && data.suggestions.length > 0);
      }
    } catch (error) {
      console.log('Autocomplete failed');
    }
  };

  const handleTailNumberChange = (text: string) => {
    setTailNumber(text.toUpperCase());
    // Clear all aircraft-related data when typing
    setAircraftData(null);
    setShowRegisterForm(false);
    setRedAlert(false);
    setShowTimeline(false);
    setTimelineData(null);
    setReport(null);
    setFlightInfo(null);
    setPresentData(null);
    // Only fetch suggestions, don't search
    fetchSuggestions(text);
  };

  const selectSuggestion = (suggestion: {tail_number: string; model_type: string; status: string}) => {
    setTailNumber(suggestion.tail_number);
    setShowSuggestions(false);
    setTailSuggestions([]);
    // Auto-search after selection
    searchAircraftByTail(suggestion.tail_number);
  };

  const searchAircraftByTail = async (tail: string) => {
    if (!tail.trim()) {
      Alert.alert('Error', 'Enter a tail number (e.g., VT-IFA)');
      return;
    }
    
    setShowSuggestions(false);
    setApiLoading(true);
    try {
      const response = await fetch(`${API_BASE}/aircraft/search/${tail}`, {
        headers: session ? { 'Authorization': `Bearer ${session.token}` } : {}
      });
      const data = await response.json();
      
      if (data.found) {
        setAircraftData(data.aircraft);
        setAircraft(data.aircraft.model_type);
        setAge(data.aircraft.age.toString());
        setRedAlert(data.aircraft.red_alert || false);
        setShowRegisterForm(false);
        setShowTimeline(false);
        setTimelineData(null);
      } else {
        setAircraftData(null);
        setShowRegisterForm(true);
        setRedAlert(false);
      }
    } catch (error) {
      Alert.alert('Error', 'Search failed');
    } finally {
      setApiLoading(false);
    }
  };

  const searchAircraft = async () => {
    searchAircraftByTail(tailNumber);
  };

  const loadAircraftTimeline = async () => {
    if (!session || !tailNumber.trim()) return;
    
    setApiLoading(true);
    try {
      const response = await fetch(`${API_BASE}/aircraft/timeline/${tailNumber}`, {
        headers: { 'Authorization': `Bearer ${session.token}` }
      });
      
      if (response.ok) {
        const data = await response.json();
        setTimelineData(data);
        setShowTimeline(true);
      } else {
        Alert.alert('Error', 'Failed to load timeline');
      }
    } catch (error) {
      Alert.alert('Error', 'Timeline fetch failed');
    } finally {
      setApiLoading(false);
    }
  };

  const registerNewAircraft = async () => {
    if (!tailNumber.trim() || !regAge.trim()) {
      Alert.alert('Error', 'Fill all required fields');
      return;
    }
    
    setApiLoading(true);
    try {
      const response = await fetch(`${API_BASE}/aircraft/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tail_number: tailNumber,
          model_type: regModel,
          age: parseInt(regAge),
          sfc_base: regSfc ? parseFloat(regSfc) : null
        })
      });
      
      const data = await response.json();
      
      if (data.success) {
        Alert.alert('Success', 'Aircraft registered!');
        setShowRegisterForm(false);
        setAircraft(regModel);
        setAge(regAge);
        searchAircraft();
      } else {
        Alert.alert('Error', data.detail || 'Registration failed');
      }
    } catch (error) {
      Alert.alert('Error', 'Registration failed');
    } finally {
      setApiLoading(false);
    }
  };

  // ==========================================
  // ML PREDICTION
  // ==========================================

  const calculateMaintenance = async () => {
    setApiLoading(true);
    try {
      const response = await fetch(
        `${API_BASE}/predict-consumables/?aircraft=${aircraft}&origin=${origin}&destination=${destination}&age=${age}`,
        { method: 'POST' }
      );
      const data = await response.json();
      
      if (response.ok) {
        setReport(data.service_checklist);
        setFlightInfo(data.flight_summary);
        setPresentData(data.present_stats);
      } else {
        Alert.alert('Error', data.detail || 'Calculation failed');
      }
    } catch (error) {
      Alert.alert('Error', 'Calculation failed');
    } finally {
      setApiLoading(false);
    }
  };

  // ==========================================
  // SIGN-OFF
  // ==========================================

  const signOffMaintenance = async () => {
    if (!session || !report) {
      Alert.alert('Error', 'Complete calculation first');
      return;
    }
    
    setApiLoading(true);
    try {
      const response = await fetch(`${API_BASE}/maintenance/sign-off`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.token}`
        },
        body: JSON.stringify({
          tail_number: tailNumber || 'UNKNOWN',
          airport_code: session.active_airport,
          engineer_id: session.user.employee_id,
          service_details: report,
          oil_topped_up: oilToppedUp
        })
      });
      
      const data = await response.json();
      
      if (data.success) {
        setSignOffResult({ signature: data.digital_signature, log_id: data.log_id });
        setShowSignOffModal(true);
      } else {
        Alert.alert('Error', data.detail || 'Sign-off failed');
      }
    } catch (error) {
      Alert.alert('Error', 'Sign-off failed');
    } finally {
      setApiLoading(false);
    }
  };

  const claimService = async (tailNo: string) => {
    if (!session) return;
    
    setApiLoading(true);
    try {
      const response = await fetch(`${API_BASE}/queue/claim/${tailNo}`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${session.token}` }
      });
      
      if (response.ok) {
        Alert.alert('Success', `Claimed ${tailNo} for service`);
        setTailNumber(tailNo);
        setActiveTab('lookup');
        searchAircraft();
        loadDashboardData();
      }
    } catch (error) {
      Alert.alert('Error', 'Failed to claim service');
    } finally {
      setApiLoading(false);
    }
  };

  // ==========================================
  // LOADING SCREEN
  // ==========================================

  if (loading) {
    return (
      <View style={styles.loadingContainer}>
        <Stack.Screen options={{ headerShown: false }} />
        <View style={styles.logoContainer}>
          <Text style={styles.logoIcon}>✈️</Text>
          <Text style={styles.logoText}>AeroTalk</Text>
          <Text style={styles.logoSubtext}>Enterprise v2.0</Text>
        </View>
        <ActivityIndicator size="large" color="#0984e3" />
      </View>
    );
  }

  // ==========================================
  // LOGIN SCREEN
  // ==========================================

  if (screen === 'login') {
    return (
      <ScrollView style={styles.authContainer} contentContainerStyle={styles.authContent}>
        <Stack.Screen options={{ headerShown: false }} />
        
        <View style={styles.authHeader}>
          <Text style={styles.logoIcon}>✈️</Text>
          <Text style={styles.authTitle}>AeroTalk</Text>
          <Text style={styles.authSubtitle}>Enterprise Ground Maintenance</Text>
        </View>
        
        <View style={styles.authCard}>
          <Text style={styles.authCardTitle}>Welcome Back</Text>
          <Text style={styles.authCardSubtitle}>Sign in to continue</Text>
          
          <View style={styles.inputGroup}>
            <Text style={styles.inputLabel}>EMPLOYEE ID</Text>
            <TextInput
              style={styles.authInput}
              placeholder="e.g., ENG-001"
              value={employeeId}
              onChangeText={setEmployeeId}
              autoCapitalize="characters"
              placeholderTextColor="#a0aec0"
            />
          </View>
          
          <View style={styles.inputGroup}>
            <Text style={styles.inputLabel}>PASSWORD</Text>
            <TextInput
              style={styles.authInput}
              placeholder="Enter password"
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              placeholderTextColor="#a0aec0"
            />
          </View>
          
          <TouchableOpacity 
            style={styles.primaryBtn}
            onPress={handleLogin}
            disabled={apiLoading}
          >
            {apiLoading ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.primaryBtnText}>SIGN IN</Text>
            )}
          </TouchableOpacity>
          
          <TouchableOpacity onPress={() => navigateTo('register')}>
            <Text style={styles.linkText}>
              New user? <Text style={styles.linkTextBold}>Create Account</Text>
            </Text>
          </TouchableOpacity>
        </View>
        
        <Text style={styles.footerText}>Secure Aviation Ground Operations</Text>
      </ScrollView>
    );
  }

  // ==========================================
  // REGISTER SCREEN
  // ==========================================

  if (screen === 'register') {
    return (
      <ScrollView style={styles.authContainer} contentContainerStyle={styles.authContent}>
        <Stack.Screen options={{ headerShown: false }} />
        
        <TouchableOpacity style={styles.backButton} onPress={goBack}>
          <Text style={styles.backButtonText}>← Back</Text>
        </TouchableOpacity>
        
        <View style={styles.authHeader}>
          <Text style={styles.logoIcon}>✈️</Text>
          <Text style={styles.authTitle}>AeroTalk</Text>
          <Text style={styles.authSubtitle}>Create Your Account</Text>
        </View>
        
        <View style={styles.authCard}>
          <View style={styles.inputRow}>
            <View style={[styles.inputGroup, { flex: 1, marginRight: 10 }]}>
              <Text style={styles.inputLabel}>EMPLOYEE ID *</Text>
              <TextInput
                style={styles.authInput}
                placeholder="ENG-001"
                value={employeeId}
                onChangeText={setEmployeeId}
                autoCapitalize="characters"
                placeholderTextColor="#a0aec0"
              />
            </View>
            <View style={[styles.inputGroup, { flex: 1 }]}>
              <Text style={styles.inputLabel}>ROLE *</Text>
              <View style={styles.pickerWrapper}>
                <Picker
                  selectedValue={regRole}
                  onValueChange={(v) => setRegRole(v)}
                  style={styles.picker}
                >
                  <Picker.Item label="Engineer" value="engineer" />
                  <Picker.Item label="Manager" value="manager" />
                </Picker>
              </View>
            </View>
          </View>
          
          <View style={styles.inputGroup}>
            <Text style={styles.inputLabel}>FULL NAME *</Text>
            <TextInput
              style={styles.authInput}
              placeholder="John Doe"
              value={name}
              onChangeText={setName}
              placeholderTextColor="#a0aec0"
            />
          </View>
          
          <View style={styles.inputGroup}>
            <Text style={styles.inputLabel}>EMAIL *</Text>
            <TextInput
              style={styles.authInput}
              placeholder="john@airline.com"
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
              placeholderTextColor="#a0aec0"
            />
          </View>
          
          <View style={styles.inputGroup}>
            <Text style={styles.inputLabel}>PASSWORD *</Text>
            <TextInput
              style={styles.authInput}
              placeholder="Minimum 6 characters"
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              placeholderTextColor="#a0aec0"
            />
          </View>
          
          <View style={styles.inputGroup}>
            <Text style={styles.inputLabel}>ASSIGNED AIRPORT</Text>
            <View style={styles.pickerWrapper}>
              <Picker
                selectedValue={regAirport}
                onValueChange={(v) => setRegAirport(v)}
                style={styles.picker}
              >
                {airports.map(ap => (
                  <Picker.Item key={ap.code} label={`${ap.name} (${ap.code})`} value={ap.code} />
                ))}
              </Picker>
            </View>
          </View>
          
          <TouchableOpacity 
            style={styles.primaryBtn}
            onPress={handleRegister}
            disabled={apiLoading}
          >
            {apiLoading ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.primaryBtnText}>CREATE ACCOUNT</Text>
            )}
          </TouchableOpacity>
          
          <TouchableOpacity onPress={goBack}>
            <Text style={styles.linkText}>
              Already registered? <Text style={styles.linkTextBold}>Sign In</Text>
            </Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    );
  }

  // ==========================================
  // AIRPORT SELECTION SCREEN
  // ==========================================

  if (screen === 'airport-select') {
    return (
      <View style={styles.airportSelectContainer}>
        <Stack.Screen options={{ headerShown: false }} />
        
        <TouchableOpacity style={styles.backButtonDark} onPress={goBack}>
          <Text style={styles.backButtonTextDark}>← Back to Login</Text>
        </TouchableOpacity>
        
        <View style={styles.airportSelectHeader}>
          <Text style={styles.welcomeText}>Welcome, {session?.user.name}!</Text>
          <Text style={styles.roleTag}>{session?.user.role.toUpperCase()}</Text>
        </View>
        
        <View style={styles.airportSelectCard}>
          <Text style={styles.airportSelectTitle}>Select Active Airport</Text>
          <Text style={styles.airportSelectSubtitle}>
            All data will be filtered for this location
          </Text>
          
          <View style={styles.airportGrid}>
            {airports.map(ap => (
              <TouchableOpacity
                key={ap.code}
                style={[
                  styles.airportOption,
                  selectedAirport === ap.code && styles.airportOptionSelected
                ]}
                onPress={() => setSelectedAirport(ap.code)}
              >
                <Text style={[
                  styles.airportCode,
                  selectedAirport === ap.code && styles.airportCodeSelected
                ]}>{ap.code}</Text>
                <Text style={[
                  styles.airportName,
                  selectedAirport === ap.code && styles.airportNameSelected
                ]}>{ap.name}</Text>
              </TouchableOpacity>
            ))}
          </View>
          
          <TouchableOpacity 
            style={styles.primaryBtn}
            onPress={handleSetAirport}
            disabled={apiLoading}
          >
            {apiLoading ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.primaryBtnText}>CONTINUE TO DASHBOARD</Text>
            )}
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  // ==========================================
  // MAIN DASHBOARD
  // ==========================================

  const ServiceCard = ({ title, present, required, action, color, unit }: any) => (
    <View style={[styles.serviceCard, { borderLeftColor: color }]}>
      <Text style={styles.serviceCardHeader}>{title}</Text>
      <View style={styles.serviceCardRow}>
        <View style={styles.serviceCardCol}>
          <Text style={styles.serviceCardLabel}>CURRENT</Text>
          <Text style={styles.serviceCardValue}>{present} {unit}</Text>
        </View>
        <View style={styles.serviceCardCol}>
          <Text style={styles.serviceCardLabel}>REQUIRED</Text>
          <Text style={styles.serviceCardValue}>{required} {unit}</Text>
        </View>
        <View style={[styles.serviceCardAction, { backgroundColor: color + '20' }]}>
          <Text style={[styles.serviceCardActionText, { color }]}>{action}</Text>
        </View>
      </View>
    </View>
  );

  return (
    <View style={styles.dashContainer}>
      <Stack.Screen options={{ headerShown: false }} />
      
      {/* Top Header */}
      <View style={styles.dashHeader}>
        <View>
          <Text style={styles.dashHeaderTitle}>
            {session?.airport_name} Airport
          </Text>
          <Text style={styles.dashHeaderSubtitle}>
            {session?.user.name} • {session?.user.role.toUpperCase()}
          </Text>
        </View>
        <TouchableOpacity onPress={() => setScreen('airport-select')} style={styles.airportBadge}>
          <Text style={styles.airportBadgeText}>{session?.active_airport}</Text>
        </TouchableOpacity>
      </View>
      
      {/* Main Content */}
      <ScrollView style={styles.dashContent} showsVerticalScrollIndicator={false}>
        
        {/* HOME TAB */}
        {activeTab === 'home' && (
          <>
            {/* Stats Cards */}
            <View style={styles.statsGrid}>
              <TouchableOpacity 
                style={[styles.statCard, { backgroundColor: '#ebf5fb' }]}
                onPress={() => setActiveTab('logs')}
              >
                <Text style={[styles.statValue, { color: '#2980b9' }]}>{stats?.services_today || 0}</Text>
                <Text style={styles.statLabel}>Today's Services</Text>
              </TouchableOpacity>
              <TouchableOpacity 
                style={[styles.statCard, { backgroundColor: '#fef5e7' }]}
                onPress={() => setActiveTab('queue')}
              >
                <Text style={[styles.statValue, { color: '#d35400' }]}>{stats?.queue_pending || 0}</Text>
                <Text style={styles.statLabel}>Queue Pending</Text>
              </TouchableOpacity>
              <TouchableOpacity 
                style={[styles.statCard, { backgroundColor: '#e8f8f5' }]}
                onPress={() => setActiveTab('queue')}
              >
                <Text style={[styles.statValue, { color: '#1abc9c' }]}>{stats?.queue_in_progress || 0}</Text>
                <Text style={styles.statLabel}>In Progress</Text>
              </TouchableOpacity>
              <TouchableOpacity 
                style={[styles.statCard, { backgroundColor: '#fdedec' }]}
                onPress={() => setActiveTab('lookup')}
              >
                <Text style={[styles.statValue, { color: '#e74c3c' }]}>{stats?.red_alerts || 0}</Text>
                <Text style={styles.statLabel}>Red Alerts</Text>
              </TouchableOpacity>
            </View>
            
            {/* Quick Actions */}
            <Text style={styles.sectionTitle}>QUICK ACTIONS</Text>
            <View style={styles.actionGrid}>
              <TouchableOpacity 
                style={styles.actionCard}
                onPress={() => setActiveTab('lookup')}
              >
                <Text style={styles.actionIcon}>🔍</Text>
                <Text style={styles.actionLabel}>Aircraft Lookup</Text>
              </TouchableOpacity>
              <TouchableOpacity 
                style={styles.actionCard}
                onPress={() => { setActiveTab('queue'); loadDashboardData(); }}
              >
                <Text style={styles.actionIcon}>📋</Text>
                <Text style={styles.actionLabel}>Service Queue</Text>
              </TouchableOpacity>
              <TouchableOpacity 
                style={styles.actionCard}
                onPress={() => { setActiveTab('logs'); loadDashboardData(); }}
              >
                <Text style={styles.actionIcon}>📝</Text>
                <Text style={styles.actionLabel}>View Logs</Text>
              </TouchableOpacity>
              <TouchableOpacity 
                style={styles.actionCard}
                onPress={() => loadDashboardData()}
              >
                <Text style={styles.actionIcon}>🔄</Text>
                <Text style={styles.actionLabel}>Refresh Data</Text>
              </TouchableOpacity>
            </View>
            
            {/* Recent Queue */}
            {queue.length > 0 && (
              <>
                <Text style={styles.sectionTitle}>PENDING AIRCRAFT</Text>
                {queue.slice(0, 3).map((item, idx) => (
                  <View key={idx} style={styles.queueCard}>
                    <View style={styles.queueCardLeft}>
                      <Text style={styles.queueTail}>{item.tail_number}</Text>
                      <Text style={styles.queueInfo}>
                        {item.aircraft_details?.model_type || 'Unknown'} • Priority {item.priority}
                      </Text>
                    </View>
                    {item.aircraft_details?.red_alert && (
                      <View style={styles.alertBadge}>
                        <Text style={styles.alertBadgeText}>⚠️ ALERT</Text>
                      </View>
                    )}
                    <TouchableOpacity 
                      style={styles.claimBtn}
                      onPress={() => claimService(item.tail_number)}
                    >
                      <Text style={styles.claimBtnText}>CLAIM</Text>
                    </TouchableOpacity>
                  </View>
                ))}
              </>
            )}
          </>
        )}
        
        {/* LOOKUP TAB */}
        {activeTab === 'lookup' && (
          <>
            <View style={styles.lookupSection}>
              <Text style={styles.sectionTitle}>AIRCRAFT LOOKUP</Text>
              <View style={{ zIndex: 100 }}>
                <View style={styles.searchRow}>
                  <TextInput
                    style={styles.searchInput}
                    placeholder="Enter Tail Number (e.g., VT-IFA)"
                    value={tailNumber}
                    onChangeText={handleTailNumberChange}
                    autoCapitalize="characters"
                    placeholderTextColor="#a0aec0"
                  />
                  <TouchableOpacity style={styles.searchBtn} onPress={searchAircraft}>
                    {apiLoading ? (
                      <ActivityIndicator color="#fff" size="small" />
                    ) : (
                      <Text style={styles.searchBtnText}>SEARCH</Text>
                    )}
                </TouchableOpacity>
                </View>
              
                {/* Autocomplete Suggestions */}
                {showSuggestions && tailSuggestions.length > 0 && (
                  <View style={styles.suggestionsContainer}>
                    {tailSuggestions.map((suggestion, idx) => (
                      <TouchableOpacity
                        key={idx}
                        style={styles.suggestionItem}
                        onPress={() => selectSuggestion(suggestion)}
                        activeOpacity={0.7}
                      >
                        <View style={styles.suggestionLeft}>
                          <Text style={styles.suggestionTail}>{suggestion.tail_number}</Text>
                          <Text style={styles.suggestionModel}>{suggestion.model_type}</Text>
                        </View>
                        <View style={[
                          styles.suggestionStatus,
                          suggestion.status === 'Flight Ready' ? styles.suggestionStatusReady : styles.suggestionStatusGrounded
                        ]}>
                          <Text style={styles.suggestionStatusText}>
                            {suggestion.status === 'Flight Ready' ? '✓' : '⚠'}
                          </Text>
                        </View>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
              </View>
              
              {/* Red Alert Banner */}
              {redAlert && (
                <View style={styles.redAlertBanner}>
                  <Text style={styles.redAlertText}>
                    ⚠️ RED ALERT: Oil top-up skipped in last 3 services!
                  </Text>
                </View>
              )}
              
              {/* Aircraft Found */}
              {aircraftData && (
                <View style={styles.aircraftFoundCard}>
                  <View style={styles.aircraftFoundHeader}>
                    <Text style={styles.aircraftFoundTail}>{aircraftData.tail_number}</Text>
                    <View style={[
                      styles.statusBadge,
                      aircraftData.status === 'Flight Ready' ? styles.statusReady : styles.statusGrounded
                    ]}>
                      <Text style={styles.statusBadgeText}>{aircraftData.status}</Text>
                    </View>
                  </View>
                  <Text style={styles.aircraftFoundInfo}>
                    {aircraftData.model_type} • Age: {aircraftData.age} years
                  </Text>
                  
                  {/* View History Timeline Button */}
                  <TouchableOpacity
                    style={styles.timelineBtn}
                    onPress={loadAircraftTimeline}
                  >
                    <Text style={styles.timelineBtnText}>
                      📜 View Maintenance History
                    </Text>
                  </TouchableOpacity>
                </View>
              )}
              
              {/* Maintenance Timeline Modal/Section */}
              {showTimeline && timelineData && (
                <View style={styles.timelineSection}>
                  <View style={styles.timelineHeader}>
                    <Text style={styles.timelineTitle}>
                      Maintenance History - {timelineData.tail_number}
                    </Text>
                    <TouchableOpacity onPress={() => setShowTimeline(false)}>
                      <Text style={styles.timelineClose}>✕</Text>
                    </TouchableOpacity>
                  </View>
                  
                  {/* Timeline Stats */}
                  <View style={styles.timelineStats}>
                    <View style={styles.timelineStat}>
                      <Text style={styles.timelineStatValue}>{timelineData.total_services}</Text>
                      <Text style={styles.timelineStatLabel}>Total Services</Text>
                    </View>
                    <View style={styles.timelineStat}>
                      <Text style={styles.timelineStatValue}>{timelineData.unique_engineers}</Text>
                      <Text style={styles.timelineStatLabel}>Engineers</Text>
                    </View>
                    <View style={styles.timelineStat}>
                      <Text style={styles.timelineStatValue}>{timelineData.oil_compliance_rate}%</Text>
                      <Text style={styles.timelineStatLabel}>Oil Compliance</Text>
                    </View>
                    <View style={styles.timelineStat}>
                      <Text style={styles.timelineStatValue}>{timelineData.airports_visited.length}</Text>
                      <Text style={styles.timelineStatLabel}>Airports</Text>
                    </View>
                  </View>
                  
                  {/* Timeline Entries */}
                  <ScrollView style={styles.timelineEntries} nestedScrollEnabled>
                    {timelineData.timeline.map((entry, idx) => (
                      <View key={entry._id} style={styles.timelineEntry}>
                        <View style={styles.timelineDot} />
                        <View style={styles.timelineEntryContent}>
                          <View style={styles.timelineEntryHeader}>
                            <Text style={styles.timelineEntryDate}>
                              {new Date(entry.timestamp).toLocaleDateString()}
                            </Text>
                            <View style={[
                              styles.timelineStatusBadge,
                              entry.approval_status === 'approved' && styles.badgeApproved,
                              entry.approval_status === 'rejected' && styles.badgeRejected,
                              entry.approval_status === 'pending' && styles.badgePending
                            ]}>
                              <Text style={styles.timelineStatusText}>
                                {entry.approval_status}
                              </Text>
                            </View>
                          </View>
                          <Text style={styles.timelineEntryLocation}>
                            📍 {entry.airport_code} • 👷 {entry.engineer_name}
                          </Text>
                          <Text style={styles.timelineEntryShift}>
                            {entry.shift === 'day' ? '☀️ Day' : '🌙 Night'} Shift
                          </Text>
                          <View style={styles.timelineConsumables}>
                            <Text style={styles.timelineConsumable}>
                              ⛽ {entry.consumables_summary?.fuel || 0} KG
                            </Text>
                            <Text style={styles.timelineConsumable}>
                              🛢️ {entry.consumables_summary?.oil || 0} QT
                            </Text>
                            {entry.oil_topped_up && (
                              <Text style={styles.oilBadge}>✅ Oil OK</Text>
                            )}
                          </View>
                        </View>
                      </View>
                    ))}
                  </ScrollView>
                </View>
              )}
              
              {/* Register New Aircraft */}
              {showRegisterForm && (
                <View style={styles.registerCard}>
                  <Text style={styles.registerTitle}>Aircraft Not Found</Text>
                  <Text style={styles.registerSubtitle}>Register {tailNumber.toUpperCase()}</Text>
                  
                  <View style={styles.inputGroup}>
                    <Text style={styles.inputLabel}>AIRCRAFT MODEL</Text>
                    <View style={styles.pickerWrapper}>
                      <Picker selectedValue={regModel} onValueChange={(v) => setRegModel(v)}>
                        <Picker.Item label="Airbus A320-200" value="A320-200" />
                        <Picker.Item label="Boeing 737-800" value="B737-800" />
                        <Picker.Item label="ATR 72-600" value="ATR72-600" />
                        <Picker.Item label="Embraer 175" value="Embraer 175" />
                      </Picker>
                    </View>
                  </View>
                  
                  <View style={styles.inputGroup}>
                    <Text style={styles.inputLabel}>AIRFRAME AGE (YEARS) *</Text>
                    <TextInput
                      style={styles.authInput}
                      placeholder="e.g., 12"
                      value={regAge}
                      onChangeText={setRegAge}
                      keyboardType="numeric"
                      placeholderTextColor="#a0aec0"
                    />
                  </View>
                  
                  <TouchableOpacity 
                    style={[styles.primaryBtn, { backgroundColor: '#27ae60' }]}
                    onPress={registerNewAircraft}
                  >
                    <Text style={styles.primaryBtnText}>REGISTER AIRCRAFT</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
            
            {/* Flight Details & Prediction - Only show when aircraft is found */}
            {aircraftData && (
              <View style={styles.predictionSection}>
                <Text style={styles.sectionTitle}>FLIGHT DETAILS</Text>
                
                <View style={styles.inputGroup}>
                  <Text style={styles.inputLabel}>AIRCRAFT MODEL</Text>
                  <View style={styles.pickerWrapper}>
                    <Picker 
                      selectedValue={aircraft} 
                      onValueChange={(v) => setAircraft(v)}
                      style={styles.picker}
                      dropdownIconColor="#fff"
                    >
                      <Picker.Item label="Airbus A320-200" value="A320-200" color="#0f172a" />
                      <Picker.Item label="Boeing 737-800" value="B737-800" color="#0f172a" />
                      <Picker.Item label="ATR 72-600" value="ATR72-600" color="#0f172a" />
                      <Picker.Item label="Embraer 175" value="Embraer 175" color="#0f172a" />
                    </Picker>
                  </View>
                </View>
                
                <View style={styles.inputRow}>
                  <View style={[styles.inputGroup, { flex: 1, marginRight: 10 }]}>
                    <Text style={styles.inputLabel}>ORIGIN</Text>
                    <View style={styles.pickerWrapper}>
                      <Picker 
                        selectedValue={origin} 
                        onValueChange={(v) => setOrigin(v)}
                        style={styles.picker}
                        dropdownIconColor="#fff"
                      >
                        {airports.map(ap => (
                          <Picker.Item key={ap.code} label={`${ap.name} (${ap.code})`} value={ap.code} color="#0f172a" />
                        ))}
                      </Picker>
                    </View>
                  </View>
                  <View style={[styles.inputGroup, { flex: 1 }]}>
                    <Text style={styles.inputLabel}>DESTINATION</Text>
                    <View style={styles.pickerWrapper}>
                      <Picker 
                        selectedValue={destination} 
                        onValueChange={(v) => setDestination(v)}
                        style={styles.picker}
                        dropdownIconColor="#fff"
                      >
                        {airports.map(ap => (
                          <Picker.Item key={ap.code} label={`${ap.name} (${ap.code})`} value={ap.code} color="#0f172a" />
                        ))}
                      </Picker>
                    </View>
                  </View>
                </View>
                
                <View style={styles.inputGroup}>
                  <Text style={styles.inputLabel}>AIRFRAME AGE (YEARS)</Text>
                  <TextInput
                    style={styles.authInput}
                    keyboardType="numeric"
                    value={age}
                    onChangeText={setAge}
                    placeholderTextColor="#a0aec0"
                  />
                </View>
                
                <TouchableOpacity style={styles.primaryBtn} onPress={calculateMaintenance}>
                  {apiLoading ? (
                    <ActivityIndicator color="#fff" />
                  ) : (
                    <Text style={styles.primaryBtnText}>CALCULATE SERVICE NEEDS</Text>
                  )}
                </TouchableOpacity>
                
                {/* Flight Summary */}
                {flightInfo && (
                  <View style={styles.flightSummary}>
                    <Text style={styles.flightSummaryText}>
                      ✈️ {flightInfo.route} | 📏 {flightInfo.distance_nm} NM | 🕒 {flightInfo.duration_hrs} Hrs
                    </Text>
                  </View>
                )}
                
                {/* Service Checklist */}
                {report && presentData && (
                  <>
                    <Text style={styles.sectionTitle}>SERVICE CHECKLIST</Text>
                    
                    <ServiceCard
                      title="Fuel"
                      present={presentData.fuel}
                      required={report.fuel?.quantity_kg ?? report.fuel?.quantity}
                      action={(report.fuel?.quantity_kg ?? report.fuel?.quantity) && (report.fuel?.quantity_kg ?? report.fuel?.quantity)! > presentData.fuel ? `REFILL ${Math.round((report.fuel?.quantity_kg ?? report.fuel?.quantity ?? 0) - presentData.fuel)} KG` : "OK"}
                      color="#27ae60"
                      unit="KG"
                    />
                    
                    <ServiceCard
                      title="Engine Oil"
                      present={`${presentData.oil}%`}
                      required="95%"
                      action={report.engine_oil?.remark === "TOP-UP" ? `ADD ${report.engine_oil?.qt_needed ?? report.engine_oil?.liters_needed ?? 0} QT` : "STABLE"}
                      color="#f39c12"
                      unit=""
                    />
                    
                    <ServiceCard
                      title="Oxygen"
                      present={presentData.oxygen_psi ?? "--"}
                      required={report.oxygen?.pressure_psi ?? report.oxygen?.quantity}
                      action={report.oxygen?.remark || "GOOD"}
                      color="#9b59b6"
                      unit="PSI"
                    />
                    
                    <ServiceCard
                      title="APU Oil Level"
                      present={presentData.apu_qt ?? "--"}
                      required={report.apu_idg_oil?.apu_qt ?? report.apu_idg_oil?.apu_liters}
                      action={report.apu_idg_oil?.remark || "OK"}
                      color="#e67e22"
                      unit="QT"
                    />

                    <ServiceCard
                      title="IDG Oil Level"
                      present={presentData.idg_qt ?? "--"}
                      required={report.apu_idg_oil?.idg_qt}
                      action={report.apu_idg_oil?.remark || "OK"}
                      color="#8e44ad"
                      unit="QT"
                    />
                    
                    {/* Sign Off Section */}
                    <View style={styles.signOffSection}>
                      <Text style={styles.sectionTitle}>COMPLETE SERVICE</Text>
                      
                      <TouchableOpacity
                        style={styles.checkboxRow}
                        onPress={() => setOilToppedUp(!oilToppedUp)}
                      >
                        <View style={[styles.checkbox, oilToppedUp && styles.checkboxChecked]}>
                          {oilToppedUp && <Text style={styles.checkmark}>✓</Text>}
                        </View>
                        <Text style={styles.checkboxLabel}>Oil Top-Up Completed</Text>
                      </TouchableOpacity>
                      
                      <TouchableOpacity
                        style={[styles.primaryBtn, { backgroundColor: '#27ae60' }]}
                        onPress={signOffMaintenance}
                      >
                        {apiLoading ? (
                          <ActivityIndicator color="#fff" />
                        ) : (
                          <Text style={styles.primaryBtnText}>SIGN OFF & LOG SERVICE</Text>
                        )}
                      </TouchableOpacity>
                    </View>
                  </>
                )}
              </View>
            )}
          </>
        )}
        
        {/* QUEUE TAB */}
        {activeTab === 'queue' && (
          <>
            <View style={styles.queueHeader}>
              <Text style={styles.sectionTitle}>SERVICE QUEUE</Text>
              <TouchableOpacity onPress={() => loadDashboardData()}>
                <Text style={styles.refreshLink}>↻ Refresh</Text>
              </TouchableOpacity>
            </View>
            
            {queue.length === 0 ? (
              <View style={styles.emptyState}>
                <Text style={styles.emptyIcon}>✈️</Text>
                <Text style={styles.emptyText}>No aircraft in queue</Text>
              </View>
            ) : (
              queue.map((item, idx) => (
                <View key={idx} style={styles.queueCardFull}>
                  <View style={styles.queueCardTop}>
                    <Text style={styles.queueTailLarge}>{item.tail_number}</Text>
                    {item.aircraft_details?.red_alert && (
                      <View style={styles.alertBadgeLarge}>
                        <Text style={styles.alertBadgeTextLarge}>⚠️ RED ALERT</Text>
                      </View>
                    )}
                  </View>
                  <Text style={styles.queueInfoLarge}>
                    {item.aircraft_details?.model_type || 'Unknown'} • Age: {item.aircraft_details?.age || '?'} years
                  </Text>
                  <View style={styles.queueCardBottom}>
                    <View style={[styles.priorityBadge, item.priority <= 2 && styles.priorityHigh]}>
                      <Text style={styles.priorityText}>Priority {item.priority}</Text>
                    </View>
                    <TouchableOpacity
                      style={styles.claimBtnLarge}
                      onPress={() => claimService(item.tail_number)}
                    >
                      <Text style={styles.claimBtnTextLarge}>CLAIM SERVICE</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ))
            )}
          </>
        )}
        
        {/* LOGS TAB */}
        {activeTab === 'logs' && (
          <>
            <View style={styles.logsHeader}>
              <Text style={styles.sectionTitle}>
                {session?.user.role === 'manager' ? 'ALL LOGS' : 'MY LOGS'}
              </Text>
              <TouchableOpacity onPress={() => loadDashboardData()}>
                <Text style={styles.refreshLink}>↻ Refresh</Text>
              </TouchableOpacity>
            </View>
            
            {logs.length === 0 ? (
              <View style={styles.emptyState}>
                <Text style={styles.emptyIcon}>📋</Text>
                <Text style={styles.emptyText}>No maintenance logs</Text>
              </View>
            ) : (
              logs.map((log, idx) => (
                <TouchableOpacity 
                  key={idx} 
                  style={styles.logCard}
                  onPress={() => {
                    setSelectedLogForDetail(log);
                    setShowLogDetailModal(true);
                  }}
                >
                  <View style={styles.logCardHeader}>
                    <Text style={styles.logTail}>{log.tail_number}</Text>
                    <Text style={styles.logDate}>
                      {new Date(log.timestamp).toLocaleDateString()}
                    </Text>
                  </View>
                  <Text style={styles.logEngineer}>
                    Engineer: {log.engineer_name || log.engineer_id}
                  </Text>
                  <View style={styles.logCardFooter}>
                    <Text style={styles.logOil}>
                      Oil: {log.oil_topped_up ? '✅ Topped' : '❌ Skipped'}
                    </Text>
                    <View style={[
                      styles.logStatusBadge,
                      log.approval_status === 'approved' ? styles.logApprovedBadge : 
                      log.approval_status === 'rejected' ? styles.logRejectedBadge : styles.logPendingBadge
                    ]}>
                      <Text style={styles.logStatusBadgeText}>
                        {log.approval_status?.toUpperCase() || 'PENDING'}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.logSigSmall}>
                    Sig: {log.digital_signature?.slice(0, 16)}...
                  </Text>
                </TouchableOpacity>
              ))
            )}
          </>
        )}
        
        {/* APPROVALS TAB (Manager Only) */}
        {activeTab === 'approvals' && session?.user.role === 'manager' && (
          <>
            <View style={styles.logsHeader}>
              <Text style={styles.sectionTitle}>PENDING APPROVALS</Text>
              <TouchableOpacity onPress={loadPendingApprovals}>
                <Text style={styles.refreshLink}>↻ Refresh</Text>
              </TouchableOpacity>
            </View>
            
            {/* Pending Approval Count */}
            <View style={styles.approvalStatsRow}>
              <View style={[styles.approvalStatCard, { backgroundColor: '#fef5e7' }]}>
                <Text style={[styles.approvalStatValue, { color: '#d35400' }]}>
                  {pendingApprovals.length}
                </Text>
                <Text style={styles.approvalStatLabel}>Pending</Text>
              </View>
              <View style={[styles.approvalStatCard, { backgroundColor: '#e8f8f5' }]}>
                <Text style={[styles.approvalStatValue, { color: '#1abc9c' }]}>
                  {stats?.services_today || 0}
                </Text>
                <Text style={styles.approvalStatLabel}>Today's Services</Text>
              </View>
            </View>
            
            {pendingApprovals.length === 0 ? (
              <View style={styles.emptyState}>
                <Text style={styles.emptyIcon}>✅</Text>
                <Text style={styles.emptyText}>No pending approvals</Text>
              </View>
            ) : (
              pendingApprovals.map((log, idx) => (
                <View key={idx} style={styles.approvalCard}>
                  <View style={styles.approvalCardHeader}>
                    <View>
                      <Text style={styles.approvalTail}>{log.tail_number}</Text>
                      <Text style={styles.approvalEngineer}>
                        {log.engineer_name || log.engineer_id}
                      </Text>
                    </View>
                    <View style={styles.approvalShiftBadge}>
                      <Text style={styles.approvalShiftText}>
                        {log.shift === 'night' ? '🌙 Night' : '☀️ Day'}
                      </Text>
                    </View>
                  </View>
                  
                  <View style={styles.approvalDetails}>
                    <Text style={styles.approvalDetailItem}>
                      📅 {new Date(log.timestamp).toLocaleString()}
                    </Text>
                    <Text style={styles.approvalDetailItem}>
                      🛢️ Oil: {log.oil_topped_up ? '✅ Topped' : '❌ Skipped'}
                    </Text>
                  </View>
                  
                  <View style={styles.approvalActions}>
                    <TouchableOpacity 
                      style={styles.approveBtn}
                      onPress={() => handleApproval(log._id, 'approve')}
                    >
                      <Text style={styles.approveBtnText}>✓ APPROVE</Text>
                    </TouchableOpacity>
                    <TouchableOpacity 
                      style={styles.rejectBtn}
                      onPress={() => {
                        setSelectedLog(log);
                        setShowApprovalModal(true);
                      }}
                    >
                      <Text style={styles.rejectBtnText}>✗ REJECT</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ))
            )}
            
            {/* Engineer Performance Section */}
            <Text style={[styles.sectionTitle, { marginTop: 24 }]}>TEAM PERFORMANCE (7 Days)</Text>
            <TouchableOpacity 
              style={styles.loadPerformanceBtn}
              onPress={loadEngineerPerformance}
            >
              <Text style={styles.loadPerformanceBtnText}>Load Performance Data</Text>
            </TouchableOpacity>
            
            {engineerPerformance.map((eng, idx) => (
              <View key={idx} style={styles.performanceCard}>
                <View style={styles.performanceHeader}>
                  <Text style={styles.performanceEngineer}>{eng._id}</Text>
                  <Text style={styles.performanceServices}>{eng.total_services} services</Text>
                </View>
                
                <View style={styles.performanceStats}>
                  <View style={styles.performanceStat}>
                    <Text style={styles.performanceStatValue}>{eng.approval_rate.toFixed(0)}%</Text>
                    <Text style={styles.performanceStatLabel}>Approval Rate</Text>
                  </View>
                  <View style={styles.performanceStat}>
                    <Text style={styles.performanceStatValue}>{eng.oil_compliance_pct.toFixed(0)}%</Text>
                    <Text style={styles.performanceStatLabel}>Oil Compliance</Text>
                  </View>
                  <View style={styles.performanceStat}>
                    <Text style={[styles.performanceStatValue, { color: eng.rejected > 0 ? '#e74c3c' : '#27ae60' }]}>
                      {eng.rejected}
                    </Text>
                    <Text style={styles.performanceStatLabel}>Rejected</Text>
                  </View>
                </View>
              </View>
            ))}
          </>
        )}
        
        {/* ANALYTICS TAB */}
        {activeTab === 'analytics' && (
          <>
            <Text style={styles.sectionTitle}>📊 Analytics Dashboard</Text>
            
            {!analyticsData ? (
              <TouchableOpacity
                style={styles.loadPerformanceBtn}
                onPress={loadAnalyticsDashboard}
              >
                <Text style={styles.loadPerformanceBtnText}>Load Analytics Data</Text>
              </TouchableOpacity>
            ) : (
              <>
                {/* Fleet Health Overview */}
                <View style={styles.analyticsCard}>
                  <Text style={styles.analyticsCardTitle}>Fleet Health</Text>
                  <View style={styles.fleetHealthGrid}>
                    <View style={[styles.healthItem, { backgroundColor: '#d4edda' }]}>
                      <Text style={[styles.healthValue, { color: '#155724' }]}>
                        {analyticsData.fleet_health.healthy}
                      </Text>
                      <Text style={[styles.healthLabel, { color: '#155724' }]}>Healthy</Text>
                    </View>
                    <View style={[styles.healthItem, { backgroundColor: '#fff3cd' }]}>
                      <Text style={[styles.healthValue, { color: '#856404' }]}>
                        {analyticsData.fleet_health.due_soon}
                      </Text>
                      <Text style={[styles.healthLabel, { color: '#856404' }]}>Due Soon</Text>
                    </View>
                    <View style={[styles.healthItem, { backgroundColor: '#f8d7da' }]}>
                      <Text style={[styles.healthValue, { color: '#721c24' }]}>
                        {analyticsData.fleet_health.overdue}
                      </Text>
                      <Text style={[styles.healthLabel, { color: '#721c24' }]}>Overdue</Text>
                    </View>
                  </View>
                  <Text style={styles.analyticsSubtext}>
                    Total tracked: {analyticsData.fleet_health.total_tracked} aircraft
                  </Text>
                </View>
                
                {/* Weekly Summary */}
                <View style={styles.analyticsCard}>
                  <Text style={styles.analyticsCardTitle}>Weekly Summary</Text>
                  <View style={styles.weeklyGrid}>
                    <View style={styles.weeklyItem}>
                      <Text style={styles.weeklyValue}>{analyticsData.weekly_summary.this_week_services}</Text>
                      <Text style={styles.weeklyLabel}>This Week</Text>
                    </View>
                    <View style={styles.weeklyItem}>
                      <Text style={styles.weeklyValue}>{analyticsData.weekly_summary.last_week_services}</Text>
                      <Text style={styles.weeklyLabel}>Last Week</Text>
                    </View>
                    <View style={styles.weeklyItem}>
                      <Text style={[
                        styles.weeklyValue,
                        { color: analyticsData.weekly_summary.trend_direction === 'up' ? '#27ae60' : 
                                 analyticsData.weekly_summary.trend_direction === 'down' ? '#e74c3c' : '#f39c12' }
                      ]}>
                        {analyticsData.weekly_summary.trend_direction === 'up' ? '↑' : 
                         analyticsData.weekly_summary.trend_direction === 'down' ? '↓' : '→'}
                        {Math.abs(analyticsData.weekly_summary.trend_percentage)}%
                      </Text>
                      <Text style={styles.weeklyLabel}>Trend</Text>
                    </View>
                  </View>
                  <View style={styles.approvalBreakdown}>
                    <Text style={styles.approvalBreakdownItem}>
                      ✅ {analyticsData.weekly_summary.approved} approved
                    </Text>
                    <Text style={styles.approvalBreakdownItem}>
                      ⏳ {analyticsData.weekly_summary.pending} pending
                    </Text>
                    <Text style={styles.approvalBreakdownItem}>
                      ❌ {analyticsData.weekly_summary.rejected} rejected
                    </Text>
                  </View>
                </View>
                
                {/* Consumables 7-Day */}
                <View style={styles.analyticsCard}>
                  <Text style={styles.analyticsCardTitle}>7-Day Consumables</Text>
                  <View style={styles.consumablesGrid}>
                    <View style={styles.consumableItem}>
                      <Text style={styles.consumableIcon}>⛽</Text>
                      <Text style={styles.consumableValue}>
                        {((analyticsData.consumables_7d?.fuel || 0) / 1000).toFixed(1)}K KG
                      </Text>
                      <Text style={styles.consumableLabel}>Fuel</Text>
                    </View>
                    <View style={styles.consumableItem}>
                      <Text style={styles.consumableIcon}>🛢️</Text>
                      <Text style={styles.consumableValue}>
                        {(analyticsData.consumables_7d?.oil || 0).toFixed(0)} QT
                      </Text>
                      <Text style={styles.consumableLabel}>Oil</Text>
                    </View>
                    <View style={styles.consumableItem}>
                      <Text style={styles.consumableIcon}>💧</Text>
                      <Text style={styles.consumableValue}>
                        {(analyticsData.consumables_7d?.hydraulic || 0).toFixed(0)} QT
                      </Text>
                      <Text style={styles.consumableLabel}>Hydraulic Fluid</Text>
                    </View>
                    <View style={styles.consumableItem}>
                      <Text style={styles.consumableIcon}>🫧</Text>
                      <Text style={styles.consumableValue}>
                        {(analyticsData.consumables_7d?.oxygen || 0).toFixed(0)} PSI
                      </Text>
                      <Text style={styles.consumableLabel}>Oxygen</Text>
                    </View>
                    <View style={styles.consumableItem}>
                      <Text style={styles.consumableIcon}>🛠️</Text>
                      <Text style={styles.consumableValue}>
                        {(analyticsData.consumables_7d?.apu_oil || 0).toFixed(0)} QT
                      </Text>
                      <Text style={styles.consumableLabel}>APU Oil</Text>
                    </View>
                    <View style={styles.consumableItem}>
                      <Text style={styles.consumableIcon}>⚙️</Text>
                      <Text style={styles.consumableValue}>
                        {(analyticsData.consumables_7d?.idg_oil || 0).toFixed(0)} QT
                      </Text>
                      <Text style={styles.consumableLabel}>IDG Oil</Text>
                    </View>
                  </View>
                  <Text style={styles.analyticsSubtext}>
                    Total services: {analyticsData.consumables_7d?.services || 0}
                  </Text>
                </View>
                
                {/* Shift Breakdown */}
                <View style={styles.analyticsCard}>
                  <Text style={styles.analyticsCardTitle}>Shift Distribution</Text>
                  <View style={styles.shiftGrid}>
                    <View style={[styles.shiftItem, { backgroundColor: '#fef9e7' }]}>
                      <Text style={styles.shiftIcon}>☀️</Text>
                      <Text style={styles.shiftValue}>
                        {analyticsData.shift_breakdown?.day?.services || 0}
                      </Text>
                      <Text style={styles.shiftLabel}>Day Shift</Text>
                    </View>
                    <View style={[styles.shiftItem, { backgroundColor: '#ebedef' }]}>
                      <Text style={styles.shiftIcon}>🌙</Text>
                      <Text style={styles.shiftValue}>
                        {analyticsData.shift_breakdown?.night?.services || 0}
                      </Text>
                      <Text style={styles.shiftLabel}>Night Shift</Text>
                    </View>
                  </View>
                </View>
                
                {/* Top Serviced Aircraft */}
                <View style={styles.analyticsCard}>
                  <Text style={styles.analyticsCardTitle}>Most Serviced Aircraft</Text>
                  {analyticsData.top_serviced_aircraft?.map((ac: any, idx: number) => (
                    <View key={ac._id} style={styles.topAircraftItem}>
                      <Text style={styles.topAircraftRank}>#{idx + 1}</Text>
                      <Text style={styles.topAircraftTail}>{ac._id}</Text>
                      <Text style={styles.topAircraftCount}>{ac.service_count} services</Text>
                    </View>
                  ))}
                </View>
                
                {/* Refresh Button */}
                <TouchableOpacity
                  style={styles.loadPerformanceBtn}
                  onPress={loadAnalyticsDashboard}
                >
                  <Text style={styles.loadPerformanceBtnText}>Refresh Analytics</Text>
                </TouchableOpacity>
              </>
            )}
          </>
        )}
        
        {/* ALERTS TAB */}
        {activeTab === 'alerts' && (
          <>
            <View style={styles.alertsHeader}>
              <Text style={styles.sectionTitle}>🔔 Notifications</Text>
              {alerts.length > 0 && (
                <TouchableOpacity onPress={markAllAlertsRead}>
                  <Text style={styles.markAllReadBtn}>Mark All Read</Text>
                </TouchableOpacity>
              )}
            </View>
            
            {/* Generate System Alerts Button */}
            <TouchableOpacity
              style={styles.generateAlertsBtn}
              onPress={generateSystemAlerts}
            >
              <Text style={styles.generateAlertsBtnText}>
                🔄 Check for System Alerts
              </Text>
            </TouchableOpacity>
            
            {alerts.length === 0 ? (
              <View style={styles.emptyState}>
                <Text style={styles.emptyStateIcon}>✅</Text>
                <Text style={styles.emptyStateText}>No notifications</Text>
                <Text style={styles.emptyStateSubtext}>You're all caught up!</Text>
              </View>
            ) : (
              alerts.map(alert => (
                <TouchableOpacity
                  key={alert._id}
                  style={[
                    styles.alertCard,
                    alert.severity === 'critical' && styles.alertCardCritical,
                    alert.severity === 'warning' && styles.alertCardWarning,
                    alert.read && styles.alertCardRead
                  ]}
                  onPress={() => !alert.read && markAlertRead(alert._id)}
                >
                  <View style={styles.alertCardHeader}>
                    <View style={styles.alertIconContainer}>
                      <Text style={styles.alertIcon}>
                        {alert.severity === 'critical' ? '🚨' : 
                         alert.severity === 'warning' ? '⚠️' : 'ℹ️'}
                      </Text>
                    </View>
                    <View style={styles.alertContent}>
                      <Text style={[styles.alertTitle, alert.read && styles.alertTitleRead]}>
                        {alert.title}
                      </Text>
                      <Text style={styles.alertMessage}>{alert.message}</Text>
                      <Text style={styles.alertTime}>
                        {new Date(alert.created_at).toLocaleString()}
                      </Text>
                    </View>
                    {!alert.read && (
                      <View style={styles.unreadDot} />
                    )}
                  </View>
                </TouchableOpacity>
              ))
            )}
            
            {/* Refresh Button */}
            <TouchableOpacity
              style={styles.loadPerformanceBtn}
              onPress={() => loadAlerts(true)}
            >
              <Text style={styles.loadPerformanceBtnText}>Refresh Notifications</Text>
            </TouchableOpacity>
          </>
        )}
        
        {/* PROFILE TAB */}
        {activeTab === 'profile' && (
          <View style={styles.profileSection}>
            <View style={styles.profileCard}>
              <View style={styles.profileAvatar}>
                <Text style={styles.profileAvatarText}>
                  {session?.user.name.charAt(0).toUpperCase()}
                </Text>
              </View>
              <Text style={styles.profileName}>{session?.user.name}</Text>
              <Text style={styles.profileId}>{session?.user.employee_id}</Text>
              <View style={styles.profileRoleBadge}>
                <Text style={styles.profileRoleText}>
                  {session?.user.role.toUpperCase()}
                </Text>
              </View>
            </View>
            
            <View style={styles.profileInfo}>
              <View style={styles.profileInfoRow}>
                <Text style={styles.profileInfoLabel}>Email</Text>
                <Text style={styles.profileInfoValue}>{session?.user.email}</Text>
              </View>
              <View style={styles.profileInfoRow}>
                <Text style={styles.profileInfoLabel}>Assigned Airport</Text>
                <Text style={styles.profileInfoValue}>{session?.user.assigned_airport}</Text>
              </View>
              <View style={styles.profileInfoRow}>
                <Text style={styles.profileInfoLabel}>Active Airport</Text>
                <Text style={styles.profileInfoValue}>{session?.active_airport}</Text>
              </View>
            </View>
            
            <TouchableOpacity
              style={[styles.primaryBtn, { backgroundColor: '#e74c3c', marginTop: 20 }]}
              onPress={handleLogout}
            >
              <Text style={styles.primaryBtnText}>LOGOUT</Text>
            </TouchableOpacity>
          </View>
        )}
        
        <View style={{ height: 100 }} />
      </ScrollView>
      
      {/* Bottom Tab Bar */}
      <View style={styles.tabBar}>
        {[
          { key: 'home', icon: '🏠', label: 'Home' },
          { key: 'lookup', icon: '🔍', label: 'Lookup' },
          { key: 'queue', icon: '📋', label: 'Queue' },
          { key: 'logs', icon: '📝', label: 'Logs' },
          ...(session?.user.role === 'manager' ? [{ key: 'approvals', icon: '✓', label: 'Approvals' }] : []),
          { key: 'alerts', icon: '🔔', label: 'Alerts', badge: unreadCount },
          { key: 'analytics', icon: '📊', label: 'Stats' },
          { key: 'profile', icon: '👤', label: 'Profile' }
        ].map(tab => (
          <TouchableOpacity
            key={tab.key}
            style={styles.tabBarItem}
            onPress={() => {
              setActiveTab(tab.key as DashTab);
              if (tab.key === 'queue' || tab.key === 'logs' || tab.key === 'home') {
                loadDashboardData();
              }
              if (tab.key === 'approvals') {
                loadPendingApprovals();
              }
              if (tab.key === 'analytics') {
                loadAnalyticsDashboard();
              }
              if (tab.key === 'alerts') {
                loadAlerts(true);
              }
            }}
          >
            <View style={styles.tabBarIconContainer}>
              <Text style={[styles.tabBarIcon, activeTab === tab.key && styles.tabBarIconActive]}>
                {tab.icon}
              </Text>
              {(tab as any).badge > 0 && (
                <View style={styles.tabBadge}>
                  <Text style={styles.tabBadgeText}>{(tab as any).badge > 9 ? '9+' : (tab as any).badge}</Text>
                </View>
              )}
            </View>
            <Text style={[styles.tabBarLabel, activeTab === tab.key && styles.tabBarLabelActive]}>
              {tab.label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
      
      {/* Rejection Modal */}
      <Modal visible={showApprovalModal} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalIcon}>📝</Text>
            <Text style={styles.modalTitle}>Reject Maintenance Log</Text>
            <Text style={styles.modalLabel}>Aircraft: {selectedLog?.tail_number}</Text>
            <Text style={styles.modalLabel}>Engineer: {selectedLog?.engineer_name}</Text>
            <TextInput
              style={[styles.input, { minHeight: 100, textAlignVertical: 'top' }]}
              placeholder="Enter rejection remarks..."
              placeholderTextColor="#64748b"
              value={approvalRemarks}
              onChangeText={setApprovalRemarks}
              multiline
            />
            <View style={styles.modalActions}>
              <TouchableOpacity
                style={[styles.secondaryBtn, { flex: 1, marginRight: 8 }]}
                onPress={() => {
                  setShowApprovalModal(false);
                  setSelectedLog(null);
                  setApprovalRemarks('');
                }}
              >
                <Text style={styles.secondaryBtnText}>CANCEL</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.rejectBtn, { flex: 1, marginLeft: 8 }]}
                onPress={() => handleApproval(selectedLog?._id || '', 'reject', approvalRemarks)}
              >
                <Text style={styles.rejectBtnText}>REJECT</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Sign-Off Success Modal */}
      <Modal visible={showSignOffModal} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalIcon}>✅</Text>
            <Text style={styles.modalTitle}>Service Completed</Text>
            <Text style={styles.modalLabel}>Digital Signature</Text>
            <Text style={styles.modalSignature}>{signOffResult?.signature}</Text>
            <Text style={styles.modalLabel}>Log ID</Text>
            <Text style={styles.modalValue}>{signOffResult?.log_id}</Text>
            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={() => {
                setShowSignOffModal(false);
                setReport(null);
                setFlightInfo(null);
                setPresentData(null);
                setTailNumber('');
                setAircraftData(null);
                setActiveTab('home');
                loadDashboardData();
              }}
            >
              <Text style={styles.primaryBtnText}>DONE</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Log Detail Modal */}
      <Modal visible={showLogDetailModal} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { maxHeight: '80%' }]}>
            <ScrollView showsVerticalScrollIndicator={false}>
              <Text style={styles.modalIcon}>📋</Text>
              <Text style={styles.modalTitle}>Maintenance Log Details</Text>
              
              {/* Basic Info */}
              <View style={styles.logDetailSection}>
                <Text style={styles.logDetailSectionTitle}>AIRCRAFT INFO</Text>
                <View style={styles.logDetailRow}>
                  <Text style={styles.logDetailLabel}>Tail Number:</Text>
                  <Text style={styles.logDetailValue}>{selectedLogForDetail?.tail_number}</Text>
                </View>
                <View style={styles.logDetailRow}>
                  <Text style={styles.logDetailLabel}>Airport:</Text>
                  <Text style={styles.logDetailValue}>{selectedLogForDetail?.airport_code}</Text>
                </View>
                <View style={styles.logDetailRow}>
                  <Text style={styles.logDetailLabel}>Timestamp:</Text>
                  <Text style={styles.logDetailValue}>
                    {selectedLogForDetail?.timestamp ? new Date(selectedLogForDetail.timestamp).toLocaleString() : '--'}
                  </Text>
                </View>
              </View>

              {/* Engineer Info */}
              <View style={styles.logDetailSection}>
                <Text style={styles.logDetailSectionTitle}>ENGINEER INFO</Text>
                <View style={styles.logDetailRow}>
                  <Text style={styles.logDetailLabel}>Engineer ID:</Text>
                  <Text style={styles.logDetailValue}>{selectedLogForDetail?.engineer_id}</Text>
                </View>
                <View style={styles.logDetailRow}>
                  <Text style={styles.logDetailLabel}>Name:</Text>
                  <Text style={styles.logDetailValue}>{selectedLogForDetail?.engineer_name || '--'}</Text>
                </View>
                <View style={styles.logDetailRow}>
                  <Text style={styles.logDetailLabel}>Shift:</Text>
                  <Text style={styles.logDetailValue}>
                    {selectedLogForDetail?.shift === 'night' ? '🌙 Night' : '☀️ Day'}
                  </Text>
                </View>
              </View>

              {/* Service Details */}
              <View style={styles.logDetailSection}>
                <Text style={styles.logDetailSectionTitle}>SERVICE DETAILS</Text>
                <View style={styles.logDetailRow}>
                  <Text style={styles.logDetailLabel}>Oil Top-Up:</Text>
                  <Text style={[styles.logDetailValue, { color: selectedLogForDetail?.oil_topped_up ? '#27ae60' : '#e74c3c' }]}>
                    {selectedLogForDetail?.oil_topped_up ? '✅ Completed' : '❌ Skipped'}
                  </Text>
                </View>
                {selectedLogForDetail?.service_details?.fuel && (
                  <View style={styles.logDetailRow}>
                    <Text style={styles.logDetailLabel}>Fuel:</Text>
                    <Text style={styles.logDetailValue}>
                      {selectedLogForDetail.service_details.fuel.quantity} KG ({selectedLogForDetail.service_details.fuel.remark})
                    </Text>
                  </View>
                )}
                {selectedLogForDetail?.service_details?.engine_oil && (
                  <View style={styles.logDetailRow}>
                    <Text style={styles.logDetailLabel}>Engine Oil:</Text>
                    <Text style={styles.logDetailValue}>
                      {selectedLogForDetail.service_details.engine_oil.liters_needed}L needed ({selectedLogForDetail.service_details.engine_oil.remark})
                    </Text>
                  </View>
                )}
                {selectedLogForDetail?.service_details?.hydraulic && (
                  <View style={styles.logDetailRow}>
                    <Text style={styles.logDetailLabel}>Hydraulic:</Text>
                    <Text style={styles.logDetailValue}>
                      {selectedLogForDetail.service_details.hydraulic.pressure} PSI ({selectedLogForDetail.service_details.hydraulic.remark})
                    </Text>
                  </View>
                )}
                {selectedLogForDetail?.service_details?.oxygen && (
                  <View style={styles.logDetailRow}>
                    <Text style={styles.logDetailLabel}>Oxygen:</Text>
                    <Text style={styles.logDetailValue}>
                      {selectedLogForDetail.service_details.oxygen.quantity}L ({selectedLogForDetail.service_details.oxygen.remark})
                    </Text>
                  </View>
                )}
                {selectedLogForDetail?.service_details?.apu_idg_oil && (
                  <View style={styles.logDetailRow}>
                    <Text style={styles.logDetailLabel}>APU/IDG Oil:</Text>
                    <Text style={styles.logDetailValue}>
                      {selectedLogForDetail.service_details.apu_idg_oil.apu_liters}L ({selectedLogForDetail.service_details.apu_idg_oil.remark})
                    </Text>
                  </View>
                )}
                {selectedLogForDetail?.service_details?.water_waste && (
                  <View style={styles.logDetailRow}>
                    <Text style={styles.logDetailLabel}>Water/Waste:</Text>
                    <Text style={styles.logDetailValue}>
                      Water: {selectedLogForDetail.service_details.water_waste.water_needed}L, Waste: {selectedLogForDetail.service_details.water_waste.waste_percent} ({selectedLogForDetail.service_details.water_waste.remark})
                    </Text>
                  </View>
                )}
              </View>

              {/* Approval Status */}
              <View style={styles.logDetailSection}>
                <Text style={styles.logDetailSectionTitle}>APPROVAL STATUS</Text>
                <View style={styles.logDetailRow}>
                  <Text style={styles.logDetailLabel}>Status:</Text>
                  <Text style={[
                    styles.logDetailValue,
                    selectedLogForDetail?.approval_status === 'approved' ? { color: '#27ae60' } :
                    selectedLogForDetail?.approval_status === 'rejected' ? { color: '#e74c3c' } :
                    { color: '#f39c12' }
                  ]}>
                    {selectedLogForDetail?.approval_status?.toUpperCase() || 'PENDING'}
                  </Text>
                </View>
                {selectedLogForDetail?.approved_by && (
                  <View style={styles.logDetailRow}>
                    <Text style={styles.logDetailLabel}>Approved By:</Text>
                    <Text style={styles.logDetailValue}>{selectedLogForDetail.approved_by}</Text>
                  </View>
                )}
                {selectedLogForDetail?.approval_timestamp && (
                  <View style={styles.logDetailRow}>
                    <Text style={styles.logDetailLabel}>Approval Date:</Text>
                    <Text style={styles.logDetailValue}>
                      {new Date(selectedLogForDetail.approval_timestamp).toLocaleString()}
                    </Text>
                  </View>
                )}
                {selectedLogForDetail?.approval_remarks && (
                  <View style={styles.logDetailRow}>
                    <Text style={styles.logDetailLabel}>Remarks:</Text>
                    <Text style={styles.logDetailValue}>{selectedLogForDetail.approval_remarks}</Text>
                  </View>
                )}
              </View>

              {/* Digital Signature */}
              <View style={styles.logDetailSection}>
                <Text style={styles.logDetailSectionTitle}>DIGITAL SIGNATURE</Text>
                <Text style={styles.modalSignature}>{selectedLogForDetail?.digital_signature}</Text>
              </View>
            </ScrollView>
            
            <TouchableOpacity
              style={[styles.primaryBtn, { marginTop: 16 }]}
              onPress={() => {
                setShowLogDetailModal(false);
                setSelectedLogForDetail(null);
              }}
            >
              <Text style={styles.primaryBtnText}>CLOSE</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// ==========================================
// STYLES
// ==========================================

const styles = StyleSheet.create({
  // Back Button Styles
  backButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 5,
    marginBottom: 10,
  },
  backButtonText: {
    color: '#60a5fa',
    fontSize: 16,
    fontWeight: '600',
  },
  backButtonDark: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 15,
    paddingHorizontal: 20,
  },
  backButtonTextDark: {
    color: '#94a3b8',
    fontSize: 15,
    fontWeight: '500',
  },
  // Loading Screen
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#0f172a',
  },
  logoContainer: {
    alignItems: 'center',
    marginBottom: 30,
  },
  logoIcon: {
    fontSize: 60,
    marginBottom: 10,
  },
  logoText: {
    fontSize: 36,
    fontWeight: '700',
    color: '#fff',
  },
  logoSubtext: {
    fontSize: 14,
    color: '#64748b',
    marginTop: 5,
  },
  
  // Auth Screens
  authContainer: {
    flex: 1,
    backgroundColor: '#0f172a',
  },
  authContent: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 24,
  },
  authHeader: {
    alignItems: 'center',
    marginBottom: 30,
  },
  authTitle: {
    fontSize: 32,
    fontWeight: '700',
    color: '#fff',
    marginTop: 10,
  },
  authSubtitle: {
    fontSize: 14,
    color: '#64748b',
    marginTop: 5,
  },
  authCard: {
    backgroundColor: '#1e293b',
    borderRadius: 16,
    padding: 24,
    marginBottom: 20,
  },
  authCardTitle: {
    fontSize: 24,
    fontWeight: '600',
    color: '#fff',
    marginBottom: 5,
  },
  authCardSubtitle: {
    fontSize: 14,
    color: '#64748b',
    marginBottom: 20,
  },
  inputGroup: {
    marginBottom: 16,
  },
  inputLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64748b',
    marginBottom: 8,
    letterSpacing: 1,
  },
  authInput: {
    backgroundColor: '#0f172a',
    borderRadius: 10,
    padding: 14,
    color: '#fff',
    fontSize: 16,
    borderWidth: 1,
    borderColor: '#334155',
  },
  inputRow: {
    flexDirection: 'row',
  },
  pickerWrapper: {
    backgroundColor: '#0f172a',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#334155',
    overflow: 'hidden',
  },
  picker: {
    color: '#fff',
    height: 50,
  },
  primaryBtn: {
    backgroundColor: '#0984e3',
    borderRadius: 10,
    padding: 16,
    alignItems: 'center',
    marginTop: 8,
  },
  primaryBtnText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 1,
  },
  linkText: {
    color: '#64748b',
    textAlign: 'center',
    marginTop: 20,
    fontSize: 14,
  },
  linkTextBold: {
    color: '#0984e3',
    fontWeight: '600',
  },
  footerText: {
    color: '#475569',
    textAlign: 'center',
    fontSize: 12,
  },
  
  // Airport Selection
  airportSelectContainer: {
    flex: 1,
    backgroundColor: '#0f172a',
    padding: 24,
    justifyContent: 'center',
  },
  airportSelectHeader: {
    alignItems: 'center',
    marginBottom: 30,
  },
  welcomeText: {
    fontSize: 24,
    fontWeight: '600',
    color: '#fff',
    marginBottom: 10,
  },
  roleTag: {
    backgroundColor: '#0984e3',
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: 20,
    color: '#fff',
    fontSize: 12,
    fontWeight: '600',
    overflow: 'hidden',
  },
  airportSelectCard: {
    backgroundColor: '#1e293b',
    borderRadius: 16,
    padding: 24,
  },
  airportSelectTitle: {
    fontSize: 20,
    fontWeight: '600',
    color: '#fff',
    marginBottom: 5,
  },
  airportSelectSubtitle: {
    fontSize: 13,
    color: '#64748b',
    marginBottom: 20,
  },
  airportGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginHorizontal: -6,
    marginBottom: 16,
  },
  airportOption: {
    width: '30%',
    backgroundColor: '#0f172a',
    borderRadius: 12,
    padding: 16,
    alignItems: 'center',
    margin: '1.5%',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  airportOptionSelected: {
    borderColor: '#0984e3',
    backgroundColor: '#0984e315',
  },
  airportCode: {
    fontSize: 20,
    fontWeight: '700',
    color: '#94a3b8',
  },
  airportCodeSelected: {
    color: '#0984e3',
  },
  airportName: {
    fontSize: 11,
    color: '#64748b',
    marginTop: 4,
  },
  airportNameSelected: {
    color: '#0984e3',
  },
  
  // Dashboard
  dashContainer: {
    flex: 1,
    backgroundColor: '#0f172a',
  },
  dashHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 50,
    paddingBottom: 16,
    backgroundColor: '#1e293b',
    borderBottomLeftRadius: 20,
    borderBottomRightRadius: 20,
  },
  dashHeaderTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#fff',
  },
  dashHeaderSubtitle: {
    fontSize: 12,
    color: '#64748b',
    marginTop: 2,
  },
  airportBadge: {
    backgroundColor: '#0984e3',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
  },
  airportBadgeText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '700',
  },
  dashContent: {
    flex: 1,
    padding: 16,
  },
  
  // Stats Grid
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginHorizontal: -6,
    marginBottom: 20,
  },
  statCard: {
    width: '46%',
    margin: '2%',
    borderRadius: 14,
    padding: 16,
    alignItems: 'center',
  },
  statValue: {
    fontSize: 28,
    fontWeight: '700',
  },
  statLabel: {
    fontSize: 11,
    color: '#475569',
    marginTop: 4,
    fontWeight: '500',
  },
  
  // Section Title
  sectionTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#64748b',
    letterSpacing: 1.5,
    marginBottom: 12,
    marginTop: 8,
  },
  
  // Action Grid
  actionGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginHorizontal: -6,
    marginBottom: 20,
  },
  actionCard: {
    width: '46%',
    margin: '2%',
    backgroundColor: '#1e293b',
    borderRadius: 14,
    padding: 20,
    alignItems: 'center',
  },
  actionIcon: {
    fontSize: 28,
    marginBottom: 8,
  },
  actionLabel: {
    fontSize: 12,
    color: '#94a3b8',
    fontWeight: '500',
  },
  
  // Queue Card
  queueCard: {
    backgroundColor: '#1e293b',
    borderRadius: 12,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
  },
  queueCardLeft: {
    flex: 1,
  },
  queueTail: {
    fontSize: 16,
    fontWeight: '700',
    color: '#fff',
  },
  queueInfo: {
    fontSize: 12,
    color: '#64748b',
    marginTop: 2,
  },
  alertBadge: {
    backgroundColor: '#fef3c7',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    marginRight: 10,
  },
  alertBadgeText: {
    fontSize: 10,
    fontWeight: '600',
    color: '#d97706',
  },
  claimBtn: {
    backgroundColor: '#0984e3',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  claimBtnText: {
    color: '#fff',
    fontSize: 11,
    fontWeight: '700',
  },
  
  // Lookup Section
  lookupSection: {
    marginBottom: 16,
  },
  searchRow: {
    flexDirection: 'row',
    marginBottom: 12,
  },
  searchInput: {
    flex: 1,
    backgroundColor: '#1e293b',
    borderRadius: 10,
    padding: 14,
    color: '#fff',
    fontSize: 15,
    marginRight: 10,
    borderWidth: 1,
    borderColor: '#334155',
  },
  searchBtn: {
    backgroundColor: '#0984e3',
    borderRadius: 10,
    paddingHorizontal: 20,
    justifyContent: 'center',
    alignItems: 'center',
  },
  searchBtnText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 12,
  },
  suggestionsContainer: {
    backgroundColor: '#1e293b',
    borderRadius: 10,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#334155',
    overflow: 'hidden',
  },
  suggestionItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#334155',
  },
  suggestionLeft: {
    flex: 1,
  },
  suggestionTail: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },
  suggestionModel: {
    color: '#94a3b8',
    fontSize: 12,
    marginTop: 2,
  },
  suggestionStatus: {
    width: 28,
    height: 28,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
  suggestionStatusReady: {
    backgroundColor: '#16a34a20',
  },
  suggestionStatusGrounded: {
    backgroundColor: '#dc262620',
  },
  suggestionStatusText: {
    fontSize: 14,
  },
  redAlertBanner: {
    backgroundColor: '#dc262620',
    borderRadius: 10,
    padding: 12,
    borderLeftWidth: 4,
    borderLeftColor: '#dc2626',
    marginBottom: 12,
  },
  redAlertText: {
    color: '#fca5a5',
    fontSize: 13,
    fontWeight: '500',
  },
  aircraftFoundCard: {
    backgroundColor: '#1e293b',
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
  },
  aircraftFoundHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  aircraftFoundTail: {
    fontSize: 22,
    fontWeight: '700',
    color: '#fff',
  },
  statusBadge: {
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 6,
  },
  statusReady: {
    backgroundColor: '#dcfce7',
  },
  statusGrounded: {
    backgroundColor: '#fee2e2',
  },
  statusBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#166534',
  },
  aircraftFoundInfo: {
    fontSize: 14,
    color: '#94a3b8',
  },
  registerCard: {
    backgroundColor: '#1e293b',
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
  },
  registerTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#fff',
  },
  registerSubtitle: {
    fontSize: 13,
    color: '#64748b',
    marginBottom: 16,
  },
  
  // Prediction Section
  predictionSection: {
    marginTop: 8,
  },
  flightSummary: {
    backgroundColor: '#1e293b',
    borderRadius: 10,
    padding: 14,
    marginTop: 16,
    marginBottom: 8,
  },
  flightSummaryText: {
    color: '#94a3b8',
    fontSize: 14,
    textAlign: 'center',
  },
  
  // Service Card
  serviceCard: {
    backgroundColor: '#1e293b',
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
    borderLeftWidth: 4,
  },
  serviceCardHeader: {
    fontSize: 14,
    fontWeight: '600',
    color: '#fff',
    marginBottom: 12,
  },
  serviceCardRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  serviceCardCol: {
    flex: 1,
  },
  serviceCardLabel: {
    fontSize: 10,
    color: '#64748b',
    marginBottom: 2,
    letterSpacing: 0.5,
  },
  serviceCardValue: {
    fontSize: 14,
    fontWeight: '600',
    color: '#fff',
  },
  serviceCardAction: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    minWidth: 90,
    alignItems: 'center',
  },
  serviceCardActionText: {
    fontSize: 11,
    fontWeight: '700',
  },
  
  // Sign Off Section
  signOffSection: {
    backgroundColor: '#1e293b',
    borderRadius: 12,
    padding: 16,
    marginTop: 8,
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
  },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: '#475569',
    marginRight: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxChecked: {
    backgroundColor: '#27ae60',
    borderColor: '#27ae60',
  },
  checkmark: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 14,
  },
  checkboxLabel: {
    color: '#94a3b8',
    fontSize: 14,
  },
  
  // Queue Tab
  queueHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  refreshLink: {
    color: '#0984e3',
    fontSize: 14,
    fontWeight: '500',
  },
  emptyState: {
    alignItems: 'center',
    paddingVertical: 60,
  },
  emptyIcon: {
    fontSize: 50,
    marginBottom: 16,
  },
  emptyText: {
    color: '#64748b',
    fontSize: 16,
  },
  queueCardFull: {
    backgroundColor: '#1e293b',
    borderRadius: 14,
    padding: 18,
    marginBottom: 12,
  },
  queueCardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  queueTailLarge: {
    fontSize: 22,
    fontWeight: '700',
    color: '#fff',
  },
  alertBadgeLarge: {
    backgroundColor: '#fef3c7',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  alertBadgeTextLarge: {
    fontSize: 11,
    fontWeight: '700',
    color: '#d97706',
  },
  queueInfoLarge: {
    fontSize: 14,
    color: '#94a3b8',
    marginBottom: 14,
  },
  queueCardBottom: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  priorityBadge: {
    backgroundColor: '#334155',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
  },
  priorityHigh: {
    backgroundColor: '#dc262630',
  },
  priorityText: {
    color: '#94a3b8',
    fontSize: 12,
    fontWeight: '500',
  },
  claimBtnLarge: {
    backgroundColor: '#0984e3',
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 10,
  },
  claimBtnTextLarge: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '700',
  },
  
  // Logs Tab
  logsHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  logCard: {
    backgroundColor: '#1e293b',
    borderRadius: 12,
    padding: 16,
    marginBottom: 10,
  },
  logCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  logTail: {
    fontSize: 18,
    fontWeight: '700',
    color: '#fff',
  },
  logDate: {
    fontSize: 12,
    color: '#64748b',
  },
  logEngineer: {
    fontSize: 13,
    color: '#94a3b8',
    marginBottom: 10,
  },
  logCardFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  logOil: {
    fontSize: 12,
    color: '#64748b',
  },
  logSig: {
    fontSize: 11,
    color: '#475569',
    fontFamily: 'monospace',
  },
  
  // Profile Tab
  profileSection: {
    paddingVertical: 20,
  },
  profileCard: {
    backgroundColor: '#1e293b',
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
    marginBottom: 20,
  },
  profileAvatar: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: '#0984e3',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  profileAvatarText: {
    fontSize: 36,
    fontWeight: '700',
    color: '#fff',
  },
  profileName: {
    fontSize: 20,
    fontWeight: '600',
    color: '#fff',
    marginBottom: 4,
  },
  profileId: {
    fontSize: 14,
    color: '#64748b',
    marginBottom: 12,
  },
  profileRoleBadge: {
    backgroundColor: '#0984e320',
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: 20,
  },
  profileRoleText: {
    color: '#0984e3',
    fontSize: 12,
    fontWeight: '700',
  },
  profileInfo: {
    backgroundColor: '#1e293b',
    borderRadius: 12,
    padding: 4,
  },
  profileInfoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    padding: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#334155',
  },
  profileInfoLabel: {
    color: '#64748b',
    fontSize: 13,
  },
  profileInfoValue: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '500',
  },
  
  // Tab Bar
  tabBar: {
    flexDirection: 'row',
    backgroundColor: '#1e293b',
    paddingVertical: 10,
    paddingBottom: 24,
    borderTopWidth: 1,
    borderTopColor: '#334155',
  },
  tabBarItem: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 6,
  },
  tabBarIcon: {
    fontSize: 22,
    marginBottom: 4,
    opacity: 0.5,
  },
  tabBarIconActive: {
    opacity: 1,
  },
  tabBarLabel: {
    fontSize: 10,
    color: '#64748b',
  },
  tabBarLabelActive: {
    color: '#0984e3',
    fontWeight: '600',
  },
  
  // Modal
  modalOverlay: {
    flex: 1,
    backgroundColor: '#00000090',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  modalContent: {
    backgroundColor: '#1e293b',
    borderRadius: 20,
    padding: 28,
    width: '100%',
    maxWidth: 340,
    alignItems: 'center',
  },
  modalIcon: {
    fontSize: 50,
    marginBottom: 16,
  },
  modalTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: '#fff',
    marginBottom: 20,
  },
  modalLabel: {
    fontSize: 11,
    color: '#64748b',
    letterSpacing: 1,
    marginTop: 12,
  },
  modalValue: {
    fontSize: 14,
    color: '#94a3b8',
    marginTop: 4,
  },
  modalSignature: {
    fontSize: 11,
    color: '#0984e3',
    fontFamily: 'monospace',
    marginTop: 4,
    textAlign: 'center',
  },
  modalActions: {
    flexDirection: 'row',
    marginTop: 20,
  },
  
  // Log Detail Modal Styles
  logDetailSection: {
    backgroundColor: '#1e3a5f',
    borderRadius: 8,
    padding: 12,
    marginBottom: 12,
  },
  logDetailSectionTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#64748b',
    marginBottom: 8,
    letterSpacing: 1,
  },
  logDetailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#2d4a6f',
  },
  logDetailLabel: {
    fontSize: 13,
    color: '#94a3b8',
    flex: 1,
  },
  logDetailValue: {
    fontSize: 13,
    color: '#e2e8f0',
    fontWeight: '600',
    flex: 2,
    textAlign: 'right',
  },
  logStatusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 4,
  },
  logApprovedBadge: {
    backgroundColor: '#27ae60',
  },
  logRejectedBadge: {
    backgroundColor: '#e74c3c',
  },
  logPendingBadge: {
    backgroundColor: '#f39c12',
  },
  logStatusBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#fff',
  },
  logSigSmall: {
    fontSize: 10,
    color: '#64748b',
    marginTop: 6,
    fontFamily: 'monospace',
  },
  
  // Approval UI Styles
  approvalCard: {
    backgroundColor: '#1e3a5f',
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
    borderLeftWidth: 4,
    borderLeftColor: '#f39c12',
  },
  approvalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  approvalAircraft: {
    fontSize: 16,
    fontWeight: '600',
    color: '#fff',
  },
  approvalTime: {
    fontSize: 12,
    color: '#64748b',
  },
  approvalEngineer: {
    fontSize: 13,
    color: '#94a3b8',
    marginBottom: 4,
  },
  approvalTask: {
    fontSize: 14,
    color: '#cbd5e1',
    marginBottom: 12,
  },
  approvalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
  },
  approveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#10b981',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
  },
  approveBtnText: {
    color: '#fff',
    fontWeight: '600',
    marginLeft: 4,
  },
  rejectBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ef4444',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
  },
  rejectBtnText: {
    color: '#fff',
    fontWeight: '600',
    marginLeft: 4,
  },
  performanceCard: {
    backgroundColor: '#1e293b',
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
  },
  performanceHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  performanceName: {
    fontSize: 15,
    fontWeight: '600',
    color: '#fff',
  },
  performanceRate: {
    fontSize: 14,
    fontWeight: '600',
    color: '#10b981',
  },
  performanceStats: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  performanceStat: {
    alignItems: 'center',
  },
  performanceStatValue: {
    fontSize: 18,
    fontWeight: '700',
    color: '#0984e3',
  },
  performanceStatLabel: {
    fontSize: 11,
    color: '#64748b',
    marginTop: 2,
  },
  
  // Additional Approval Styles
  approvalStatsRow: {
    flexDirection: 'row',
    marginBottom: 16,
    gap: 12,
  },
  approvalStatCard: {
    flex: 1,
    borderRadius: 12,
    padding: 16,
    alignItems: 'center',
  },
  approvalStatValue: {
    fontSize: 28,
    fontWeight: '700',
  },
  approvalStatLabel: {
    fontSize: 12,
    color: '#1e293b',
    marginTop: 4,
  },
  approvalCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  approvalTail: {
    fontSize: 18,
    fontWeight: '700',
    color: '#fff',
  },
  approvalShiftBadge: {
    backgroundColor: '#334155',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  approvalShiftText: {
    fontSize: 12,
    color: '#cbd5e1',
    textTransform: 'capitalize',
  },
  approvalDetails: {
    marginBottom: 12,
  },
  approvalDetailItem: {
    fontSize: 13,
    color: '#94a3b8',
    marginBottom: 4,
  },
  loadPerformanceBtn: {
    backgroundColor: '#334155',
    padding: 16,
    borderRadius: 12,
    alignItems: 'center',
    marginBottom: 16,
  },
  loadPerformanceBtnText: {
    color: '#cbd5e1',
    fontSize: 14,
    fontWeight: '600',
  },
  performanceEngineer: {
    fontSize: 15,
    fontWeight: '600',
    color: '#fff',
  },
  performanceServices: {
    fontSize: 13,
    color: '#64748b',
    marginLeft: 'auto',
  },
  input: {
    backgroundColor: '#0f172a',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 12,
    padding: 16,
    color: '#fff',
    fontSize: 14,
    marginTop: 12,
  },
  secondaryBtn: {
    backgroundColor: '#334155',
    padding: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  secondaryBtnText: {
    color: '#cbd5e1',
    fontWeight: '600',
    fontSize: 14,
  },
  
  // Analytics Dashboard Styles
  analyticsCard: {
    backgroundColor: '#1e293b',
    borderRadius: 16,
    padding: 20,
    marginBottom: 16,
  },
  analyticsCardTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#fff',
    marginBottom: 16,
  },
  analyticsSubtext: {
    fontSize: 12,
    color: '#64748b',
    marginTop: 12,
    textAlign: 'center',
  },
  fleetHealthGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 10,
  },
  healthItem: {
    flex: 1,
    borderRadius: 12,
    padding: 16,
    alignItems: 'center',
  },
  healthValue: {
    fontSize: 32,
    fontWeight: '800',
  },
  healthLabel: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 4,
  },
  weeklyGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  weeklyItem: {
    flex: 1,
    alignItems: 'center',
  },
  weeklyValue: {
    fontSize: 28,
    fontWeight: '700',
    color: '#0984e3',
  },
  weeklyLabel: {
    fontSize: 12,
    color: '#64748b',
    marginTop: 4,
  },
  approvalBreakdown: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#334155',
  },
  approvalBreakdownItem: {
    fontSize: 13,
    color: '#94a3b8',
  },
  consumablesGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  consumableItem: {
    flex: 1,
    alignItems: 'center',
    padding: 8,
  },
  consumableIcon: {
    fontSize: 24,
    marginBottom: 8,
  },
  consumableValue: {
    fontSize: 16,
    fontWeight: '700',
    color: '#fff',
  },
  consumableLabel: {
    fontSize: 11,
    color: '#64748b',
    marginTop: 4,
  },
  shiftGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
  },
  shiftItem: {
    flex: 1,
    borderRadius: 12,
    padding: 20,
    alignItems: 'center',
  },
  shiftIcon: {
    fontSize: 28,
    marginBottom: 8,
  },
  shiftValue: {
    fontSize: 24,
    fontWeight: '700',
    color: '#1e293b',
  },
  shiftLabel: {
    fontSize: 12,
    color: '#64748b',
    marginTop: 4,
  },
  topAircraftItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#334155',
  },
  topAircraftRank: {
    fontSize: 14,
    fontWeight: '700',
    color: '#64748b',
    width: 30,
  },
  topAircraftTail: {
    fontSize: 16,
    fontWeight: '600',
    color: '#fff',
    flex: 1,
  },
  topAircraftCount: {
    fontSize: 14,
    color: '#0984e3',
    fontWeight: '600',
  },
  
  // Tab Badge Styles
  tabBarIconContainer: {
    position: 'relative',
  },
  tabBadge: {
    position: 'absolute',
    top: -5,
    right: -8,
    backgroundColor: '#e74c3c',
    borderRadius: 10,
    minWidth: 16,
    height: 16,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  tabBadgeText: {
    color: '#fff',
    fontSize: 10,
    fontWeight: '700',
  },
  
  // Alerts Tab Styles
  alertsHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  markAllReadBtn: {
    color: '#0984e3',
    fontSize: 14,
    fontWeight: '600',
  },
  generateAlertsBtn: {
    backgroundColor: '#1e293b',
    padding: 14,
    borderRadius: 12,
    alignItems: 'center',
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#334155',
    borderStyle: 'dashed',
  },
  generateAlertsBtnText: {
    color: '#94a3b8',
    fontSize: 14,
  },
  emptyStateIcon: {
    fontSize: 50,
    marginBottom: 16,
  },
  emptyStateText: {
    fontSize: 18,
    fontWeight: '600',
    color: '#fff',
    marginBottom: 4,
  },
  emptyStateSubtext: {
    fontSize: 14,
    color: '#64748b',
  },
  alertCard: {
    backgroundColor: '#1e293b',
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
    borderLeftWidth: 4,
    borderLeftColor: '#0984e3',
  },
  alertCardCritical: {
    borderLeftColor: '#e74c3c',
    backgroundColor: '#2d1f1f',
  },
  alertCardWarning: {
    borderLeftColor: '#f39c12',
    backgroundColor: '#2d2a1f',
  },
  alertCardRead: {
    opacity: 0.6,
  },
  alertCardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  alertIconContainer: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#0f172a',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  alertIcon: {
    fontSize: 20,
  },
  alertContent: {
    flex: 1,
  },
  alertTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: '#fff',
    marginBottom: 4,
  },
  alertTitleRead: {
    color: '#94a3b8',
  },
  alertMessage: {
    fontSize: 13,
    color: '#94a3b8',
    lineHeight: 18,
    marginBottom: 8,
  },
  alertTime: {
    fontSize: 11,
    color: '#64748b',
  },
  unreadDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#0984e3',
    marginLeft: 8,
  },
  
  // Timeline Styles
  timelineBtn: {
    backgroundColor: '#334155',
    padding: 12,
    borderRadius: 10,
    marginTop: 12,
    alignItems: 'center',
  },
  timelineBtnText: {
    color: '#cbd5e1',
    fontSize: 14,
    fontWeight: '600',
  },
  timelineSection: {
    backgroundColor: '#1e293b',
    borderRadius: 16,
    padding: 16,
    marginTop: 16,
    maxHeight: 400,
  },
  timelineHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  timelineTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#fff',
  },
  timelineClose: {
    fontSize: 20,
    color: '#64748b',
    padding: 4,
  },
  timelineStats: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: '#0f172a',
    borderRadius: 12,
    padding: 12,
    marginBottom: 16,
  },
  timelineStat: {
    alignItems: 'center',
  },
  timelineStatValue: {
    fontSize: 18,
    fontWeight: '700',
    color: '#0984e3',
  },
  timelineStatLabel: {
    fontSize: 10,
    color: '#64748b',
    marginTop: 2,
  },
  timelineEntries: {
    maxHeight: 250,
  },
  timelineEntry: {
    flexDirection: 'row',
    marginBottom: 16,
  },
  timelineDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#0984e3',
    marginRight: 12,
    marginTop: 4,
  },
  timelineEntryContent: {
    flex: 1,
    backgroundColor: '#0f172a',
    borderRadius: 12,
    padding: 12,
  },
  timelineEntryHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  timelineEntryDate: {
    fontSize: 14,
    fontWeight: '600',
    color: '#fff',
  },
  timelineStatusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
    backgroundColor: '#64748b',
  },
  badgeApproved: {
    backgroundColor: '#10b981',
  },
  badgeRejected: {
    backgroundColor: '#ef4444',
  },
  badgePending: {
    backgroundColor: '#f39c12',
  },
  timelineStatusText: {
    fontSize: 10,
    color: '#fff',
    fontWeight: '600',
    textTransform: 'uppercase',
  },
  timelineEntryLocation: {
    fontSize: 12,
    color: '#94a3b8',
    marginBottom: 4,
  },
  timelineEntryShift: {
    fontSize: 12,
    color: '#64748b',
    marginBottom: 8,
  },
  timelineConsumables: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  timelineConsumable: {
    fontSize: 11,
    color: '#94a3b8',
    backgroundColor: '#1e293b',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  oilBadge: {
    fontSize: 11,
    color: '#10b981',
    backgroundColor: '#064e3b',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
});
