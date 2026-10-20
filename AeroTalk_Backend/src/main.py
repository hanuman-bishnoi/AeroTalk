from fastapi import FastAPI, HTTPException, Header, Depends
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from typing import Optional, List
from datetime import datetime
import pandas as pd
import joblib
import os
import math
import random
import sys

# Add parent directory to path for database import
sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from database import (
    search_aircraft, register_aircraft, update_aircraft_status,
    save_maintenance_log, get_maintenance_logs, check_oil_alert,
    get_airport_inventory, deduct_inventory, initialize_airport_inventory,
    get_aircraft_at_airport, get_airport_service_summary,
    add_to_service_queue, get_service_queue, update_queue_status,
    get_engineer_active_service, get_logs_by_role, get_airport_stats,
    save_maintenance_log_v2, get_pending_approvals, approve_maintenance_log,
    get_approval_history, get_shift_stats, get_engineer_performance,
    get_fleet_health_overview, get_consumables_trends, get_service_frequency_by_aircraft,
    get_weekly_summary, get_shift_analytics,
    create_alert, get_user_alerts, mark_alert_read, mark_all_alerts_read,
    get_unread_count, generate_system_alerts, create_rejection_alert,
    get_aircraft_timeline, autocomplete_aircraft
)
from src.auth import (
    register_user, login_user, logout_user, validate_token,
    update_active_airport, get_user_profile, get_current_shift,
    set_session_shift, get_session_shift, get_all_engineers, deactivate_user
)

app = FastAPI(title="AeroTalk Enterprise API v2.0")

# CORS Middleware for frontend
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ==========================================
# AUTH REQUEST MODELS
# ==========================================

class UserRegisterRequest(BaseModel):
    employee_id: str
    name: str
    email: str
    password: str
    role: str = "engineer"
    assigned_airport: str = "BOM"

class UserLoginRequest(BaseModel):
    employee_id: str
    password: str

class SetAirportRequest(BaseModel):
    airport_code: str

# ==========================================
# AUTH DEPENDENCY
# ==========================================

async def get_current_user(authorization: str = Header(None)):
    """Validate token and return current user session"""
    if not authorization:
        raise HTTPException(status_code=401, detail="Not authenticated")
    
    token = authorization.replace("Bearer ", "")
    session = await validate_token(token)
    
    if not session:
        raise HTTPException(status_code=401, detail="Invalid or expired token")
    
    return session

async def require_manager(current_user: dict = Depends(get_current_user)):
    """Require manager role"""
    if current_user["role"] != "manager":
        raise HTTPException(status_code=403, detail="Manager access required")
    return current_user

# ==========================================
# AUTH ENDPOINTS
# ==========================================

@app.post("/auth/register")
async def register_endpoint(request: UserRegisterRequest):
    """Register a new user (Engineer or Manager)"""
    result = await register_user({
        "employee_id": request.employee_id,
        "name": request.name,
        "email": request.email,
        "password": request.password,
        "role": request.role,
        "assigned_airport": request.assigned_airport
    })
    
    if not result["success"]:
        raise HTTPException(status_code=400, detail=result["error"])
    
    return result

@app.post("/auth/login")
async def login_endpoint(request: UserLoginRequest):
    """Login and get auth token"""
    result = await login_user(request.employee_id, request.password)
    
    if not result["success"]:
        raise HTTPException(status_code=401, detail=result["error"])
    
    return result

@app.post("/auth/logout")
async def logout_endpoint(authorization: str = Header(None)):
    """Logout and invalidate token"""
    if not authorization:
        raise HTTPException(status_code=401, detail="Not authenticated")
    
    token = authorization.replace("Bearer ", "")
    await logout_user(token)
    
    return {"success": True, "message": "Logged out successfully"}

@app.get("/auth/me")
async def get_current_user_endpoint(current_user: dict = Depends(get_current_user)):
    """Get current user profile and session info"""
    profile = await get_user_profile(current_user["employee_id"])
    return {
        "user": profile,
        "session": {
            "active_airport": current_user["active_airport"],
            "role": current_user["role"]
        }
    }

@app.post("/auth/set-airport")
async def set_airport_endpoint(
    request: SetAirportRequest,
    authorization: str = Header(None)
):
    """Set active airport for current session"""
    print(f"[DEBUG] set-airport called with: airport_code='{request.airport_code}', auth={'yes' if authorization else 'no'}")
    
    if not authorization:
        raise HTTPException(status_code=401, detail="Not authenticated")
    
    token = authorization.replace("Bearer ", "")
    
    if request.airport_code.upper() not in AIRPORTS:
        print(f"[DEBUG] Invalid airport code: '{request.airport_code}', valid: {list(AIRPORTS.keys())}")
        raise HTTPException(status_code=400, detail=f"Invalid airport code: {request.airport_code}")
    
    result = await update_active_airport(token, request.airport_code)
    print(f"[DEBUG] update_active_airport result: {result}")
    
    if not result["success"]:
        raise HTTPException(status_code=400, detail=result["error"])
    
    return {
        "success": True,
        "active_airport": result["active_airport"],
        "airport_name": AIRPORTS[result["active_airport"]]["name"]
    }

@app.get("/airports")
async def get_airports():
    """Get list of all airports"""
    return {
        "airports": [
            {"code": code, "name": data["name"]}
            for code, data in AIRPORTS.items()
        ]
    }

# Request Models
class AircraftRegisterRequest(BaseModel):
    tail_number: str
    model_type: str
    age: int
    sfc_base: Optional[float] = None
    total_flight_hours: Optional[int] = 0

class MaintenanceSignOffRequest(BaseModel):
    tail_number: str
    airport_code: str
    engineer_id: str
    engineer_name: Optional[str] = None
    service_details: dict
    oil_topped_up: bool = False
    shift: Optional[str] = None  # day or night

# 1. SETUP PATHS
BASE_PATH = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODEL_DIR = os.path.join(BASE_PATH, "models")

# 2. AIRPORT DATABASE (Coordinates for Haversine)
AIRPORTS = {
    "BOM": {"lat": 19.0896, "lon": 72.8656, "name": "Mumbai"},
    "DEL": {"lat": 28.5562, "lon": 77.1000, "name": "Delhi"},
    "BLR": {"lat": 13.1986, "lon": 77.7066, "name": "Bangalore"},
    "HYD": {"lat": 17.2403, "lon": 78.4298, "name": "Hyderabad"},
    "MAA": {"lat": 12.9941, "lon": 80.1709, "name": "Chennai"},
    "CCU": {"lat": 22.6547, "lon": 88.4467, "name": "Kolkata"},
    "PNQ": {"lat": 18.5822, "lon": 73.9197, "name": "Pune"},
    "GOI": {"lat": 15.3800, "lon": 73.8314, "name": "Goa"}
}

# 3. AIRCRAFT SPECIFICATIONS (Physical Capacities & Performance)
AIRCRAFT_SPECS = {
    "A320-200": {
        "sfc": 2400, "speed": 450, "water_cap": 200, "waste_cap": 170, 
        "eng_oil_cap": 20, "apu_oil_cap": 6, "idg_oil_cap": 4, "oxy_cap": 50
    },
    "B737-800": {
        "sfc": 2460, "speed": 435, "water_cap": 227, "waste_cap": 227, 
        "eng_oil_cap": 25, "apu_oil_cap": 7, "idg_oil_cap": 5, "oxy_cap": 55
    },
    "ATR72-600": {
        "sfc": 762, "speed": 250, "water_cap": 15, "waste_cap": 50, 
        "eng_oil_cap": 6, "apu_oil_cap": 2, "idg_oil_cap": 2, "oxy_cap": 15
    },
    "Embraer 175": {
        "sfc": 1450, "speed": 415, "water_cap": 110, "waste_cap": 95, 
        "eng_oil_cap": 12, "apu_oil_cap": 4, "idg_oil_cap": 3, "oxy_cap": 30
    }
}

# 4. LOAD ML MODELS
try:
    models = {
        "fuel": joblib.load(os.path.join(MODEL_DIR, "fuel_model.pkl")),
        "hyd": joblib.load(os.path.join(MODEL_DIR, "hyd_model.pkl")),
        "eng_oil": joblib.load(os.path.join(MODEL_DIR, "eng_oil_model.pkl")),
        "apu_oil": joblib.load(os.path.join(MODEL_DIR, "apu_oil_model.pkl")),
        "idg_oil": joblib.load(os.path.join(MODEL_DIR, "idg_oil_model.pkl")),
        "oxygen": joblib.load(os.path.join(MODEL_DIR, "oxygen_model.pkl")),
        "water": joblib.load(os.path.join(MODEL_DIR, "water_model.pkl")),
        "waste": joblib.load(os.path.join(MODEL_DIR, "waste_model.pkl"))
    }
except Exception as e:
    print(f"CRITICAL: Models failed to load. Check path: {MODEL_DIR}")

# 5. HELPER: ROUTE & TIME LOGIC
def calculate_route_metrics(origin_code, dest_code, aircraft_type):
    if origin_code not in AIRPORTS or dest_code not in AIRPORTS:
        return None, None
    
    # Haversine Distance Calculation
    lat1, lon1 = math.radians(AIRPORTS[origin_code]["lat"]), math.radians(AIRPORTS[origin_code]["lon"])
    lat2, lon2 = math.radians(AIRPORTS[dest_code]["lat"]), math.radians(AIRPORTS[dest_code]["lon"])
    dlon, dlat = lon2 - lon1, lat2 - lat1
    a = math.sin(dlat/2)**2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon/2)**2
    c = 2 * math.asin(math.sqrt(a))
    distance_nm = c * 3440 
    
    # Duration Calculation
    cruise_speed = AIRCRAFT_SPECS[aircraft_type]["speed"]
    duration_hrs = (distance_nm / cruise_speed) + 0.5 # 30 min operational buffer
    return round(distance_nm, 2), round(duration_hrs, 2)

@app.get("/")
def read_root():
    return {"status": "AeroTalk API v3.2 Online", "systems_monitored": 6}

@app.post("/predict-consumables/")
async def predict_consumables(aircraft: str, origin: str, destination: str, age: int, weather: float = 0.5):
    if aircraft not in AIRCRAFT_SPECS:
        raise HTTPException(status_code=404, detail="Aircraft not supported")
    
    distance, duration = calculate_route_metrics(origin, destination, aircraft)
    specs = AIRCRAFT_SPECS[aircraft]

    try:
        # Prepare Feature Vector for ML
        route_code = f"{origin}-{destination}"
        input_data = pd.DataFrame([[
            aircraft, route_code, specs['sfc'], age, distance, duration, weather
        ]], columns=['Aircraft', 'Route', 'SFC_Base', 'Age_Yrs', 'Distance_NM', 'Duration_Hrs', 'Weather_Idx'])

        # Inference: Predict quantities for next flight
        res = {name: model.predict(input_data)[0] for name, model in models.items()}

        # SENSOR SIMULATION: Generating "Present" state after landing
        present_fuel = round(specs['sfc'] * random.uniform(1.2, 1.6), 0)
        present_oil = round(random.uniform(82.0, 89.0), 1)
        present_hyd_psi = round(random.uniform(2400, 2900), 0)
        present_oxy_psi = round(random.uniform(1200, 1800), 0)
        present_apu_qt = round((specs['apu_oil_cap'] * random.uniform(0.78, 0.95)) * 1.05669, 2)
        present_idg_qt = round((specs['idg_oil_cap'] * random.uniform(0.78, 0.95)) * 1.05669, 2)
        present_water = round(specs['water_cap'] * random.uniform(0.1, 0.25), 1)
        present_waste = round(specs['waste_cap'] * random.uniform(0.6, 0.85), 1)

        return {
            "flight_summary": {
                "route": f"{origin} ✈ {destination}",
                "distance_nm": distance,
                "duration_hrs": duration,
                "aircraft": aircraft
            },
            "present_stats": {
                "fuel": present_fuel,
                "oil": present_oil,
                "hydraulic_psi": present_hyd_psi,
                "oxygen_psi": present_oxy_psi,
                "apu_qt": present_apu_qt,
                "idg_qt": present_idg_qt,
                "water": present_water,
                "waste": present_waste
            },
            "service_checklist": {
                "fuel": {
                    "quantity_kg": round(res['fuel'], 0),
                    "remark": "OK"
                },
                "engine_oil": {
                    "level": f"{round(res['eng_oil'], 1)} %",
                    "qt_needed": round((specs['eng_oil_cap'] * (0.95 - present_oil/100)) * 1.05669, 2),
                    "remark": "TOP-UP" if present_oil < 90 else "STABLE"
                },
                "hydraulic": {
                    "quantity_qt": round(max(0, (3000 - res['hyd']) / 100), 2),
                    "remark": "TOP-UP" if res['hyd'] < 2600 else "STABLE"
                },
                "oxygen": {
                    "pressure_psi": round(res['oxygen'], 0),
                    "remark": "REFILL" if res['oxygen'] < 1200 else "GOOD"
                },
                "apu_idg_oil": {
                    "apu_qt": round(res['apu_oil'] * 1.05669, 2),
                    "idg_qt": round(res['idg_oil'] * 1.05669, 2),
                    "remark": "SERVICE" if (res['apu_oil'] < (specs['apu_oil_cap'] * 0.85) or res['idg_oil'] < (specs['idg_oil_cap'] * 0.85)) else "OK"
                },
                "water_waste": {
                    "water_needed": round(specs['water_cap'] - present_water, 1),
                    "waste_percent": f"{round((present_waste/specs['waste_cap'])*100, 1)} %",
                    "remark": "DRAIN" if (present_waste/specs['waste_cap']) > 0.8 else "READY"
                }
            }
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

# ==========================================
# 2. AIRCRAFT REGISTRY ENDPOINTS
# ==========================================

@app.get("/aircraft/search/{tail_number}")
async def search_aircraft_endpoint(tail_number: str):
    """Search for aircraft by tail number. Returns aircraft data or 'not_found'."""
    aircraft = await search_aircraft(tail_number)
    if aircraft:
        # Check for red alerts (skipped oil top-ups)
        red_alert = await check_oil_alert(tail_number)
        aircraft["red_alert"] = red_alert
        return {"found": True, "aircraft": aircraft}
    return {"found": False, "message": "Aircraft not registered. Please register."}

@app.get("/aircraft/autocomplete")
async def autocomplete_aircraft_endpoint(q: str = "", limit: int = 10):
    """Get autocomplete suggestions for tail numbers"""
    suggestions = await autocomplete_aircraft(q, limit)
    return {"suggestions": suggestions}

@app.post("/aircraft/register")
async def register_aircraft_endpoint(request: AircraftRegisterRequest):
    """Register a new aircraft in the system"""
    # Auto-calculate SFC if not provided
    sfc = request.sfc_base
    if not sfc and request.model_type in AIRCRAFT_SPECS:
        sfc = AIRCRAFT_SPECS[request.model_type]["sfc"]
    
    aircraft_data = {
        "tail_number": request.tail_number,
        "model_type": request.model_type,
        "age": request.age,
        "sfc_base": sfc,
        "total_flight_hours": request.total_flight_hours
    }
    
    # Check if already exists
    existing = await search_aircraft(request.tail_number)
    if existing:
        raise HTTPException(status_code=400, detail="Aircraft already registered")
    
    result = await register_aircraft(aircraft_data)
    if result:
        return {"success": True, "aircraft_id": result, "message": "Aircraft registered successfully"}
    raise HTTPException(status_code=500, detail="Failed to register aircraft")

# ==========================================
# 3. DIGITAL LOGBOOK & SIGN-OFF ENDPOINTS
# ==========================================

@app.post("/maintenance/sign-off")
async def sign_off_maintenance(request: MaintenanceSignOffRequest):
    """Sign off a maintenance service with digital signature (requires manager approval)"""
    # Auto-detect shift if not provided
    shift = request.shift if request.shift else get_current_shift()
    
    log_data = {
        "tail_number": request.tail_number,
        "airport_code": request.airport_code,
        "engineer_id": request.engineer_id,
        "engineer_name": request.engineer_name or "",
        "shift": shift,
        "service_details": request.service_details,
        "oil_topped_up": request.oil_topped_up
    }
    
    # Use v2 with approval workflow
    result = await save_maintenance_log_v2(log_data)
    
    # Update aircraft status and last serviced airport
    await update_aircraft_status(
        request.tail_number, 
        "Flight Ready", 
        request.airport_code
    )
    
    # Deduct from inventory
    consumables = {}
    if "fuel" in request.service_details:
        consumables["fuel"] = request.service_details["fuel"].get("quantity_kg", request.service_details["fuel"].get("quantity", 0))
    if "engine_oil" in request.service_details:
        consumables["engine_oil"] = request.service_details["engine_oil"].get("qt_needed", request.service_details["engine_oil"].get("liters_needed", 0))
    if "hydraulic" in request.service_details:
        consumables["hydraulic"] = request.service_details["hydraulic"].get("quantity_qt", request.service_details["hydraulic"].get("quantity", 0))
    if "oxygen" in request.service_details:
        consumables["oxygen"] = request.service_details["oxygen"].get("pressure_psi", request.service_details["oxygen"].get("quantity", 0))
    if "apu_idg_oil" in request.service_details:
        apu_qt = request.service_details["apu_idg_oil"].get("apu_qt", request.service_details["apu_idg_oil"].get("apu_liters", 0))
        idg_qt = request.service_details["apu_idg_oil"].get("idg_qt", 0)
        consumables["apu_oil"] = apu_qt
        consumables["idg_oil"] = idg_qt
    
    await deduct_inventory(request.airport_code, consumables)
    
    return {
        "success": True,
        "log_id": result["log_id"],
        "digital_signature": result["signature"],
        "shift": shift,
        "approval_status": "pending",
        "message": "Maintenance logged. Pending manager approval."
    }

@app.get("/maintenance/logs/{tail_number}")
async def get_aircraft_logs(tail_number: str, limit: int = 10):
    """Get maintenance history for an aircraft"""
    logs = await get_maintenance_logs(tail_number, limit)
    return {"tail_number": tail_number.upper(), "logs": logs}

# ==========================================
# 4. INVENTORY ENDPOINTS
# ==========================================

@app.get("/inventory/{airport_code}")
async def get_inventory(airport_code: str):
    """Get current inventory levels for an airport"""
    inventory = await get_airport_inventory(airport_code)
    if not inventory:
        # Initialize with defaults if not exists
        await initialize_airport_inventory(airport_code)
        inventory = await get_airport_inventory(airport_code)
    return inventory

@app.post("/inventory/initialize/{airport_code}")
async def initialize_inventory(airport_code: str):
    """Initialize inventory for a new airport"""
    existing = await get_airport_inventory(airport_code)
    if existing:
        return {"message": "Inventory already exists", "inventory": existing}
    
    result = await initialize_airport_inventory(airport_code)
    if result:
        return {"success": True, "message": f"Inventory initialized for {airport_code}"}
    raise HTTPException(status_code=500, detail="Failed to initialize inventory")

# ==========================================
# 5. PREDICTIVE ALERTS ENDPOINTS
# ==========================================

@app.get("/alerts/{tail_number}")
async def get_aircraft_alerts(tail_number: str):
    """Check for predictive maintenance alerts"""
    red_alert = await check_oil_alert(tail_number)
    alerts = []
    
    if red_alert:
        alerts.append({
            "type": "RED_ALERT",
            "severity": "critical",
            "message": f"Aircraft {tail_number.upper()} has skipped oil top-up in last 3 services!",
            "action": "Mandatory oil service required before next flight"
        })
    
    # Get recent logs for additional analysis
    logs = await get_maintenance_logs(tail_number, limit=5)
    
    return {
        "tail_number": tail_number.upper(),
        "red_alert": red_alert,
        "alerts": alerts,
        "recent_services": len(logs)
    }

# ==========================================
# 6. AIRPORT DASHBOARD ENDPOINTS
# ==========================================

@app.get("/dashboard/{airport_code}")
async def get_airport_dashboard(airport_code: str):
    """Get dashboard data for a specific airport"""
    aircraft_list = await get_aircraft_at_airport(airport_code)
    service_summary = await get_airport_service_summary(airport_code)
    inventory = await get_airport_inventory(airport_code)
    
    # Categorize aircraft
    flight_ready = [a for a in aircraft_list if a.get("status") == "Flight Ready"]
    grounded = [a for a in aircraft_list if a.get("status") == "Grounded"]
    with_alerts = [a for a in aircraft_list if a.get("red_alert")]
    
    return {
        "airport_code": airport_code.upper(),
        "airport_name": AIRPORTS.get(airport_code.upper(), {}).get("name", "Unknown"),
        "summary": {
            "total_aircraft": len(aircraft_list),
            "flight_ready": len(flight_ready),
            "grounded": len(grounded),
            "red_alerts": len(with_alerts),
            "total_services": service_summary.get("total_services", 0) if service_summary else 0
        },
        "aircraft": aircraft_list,
        "inventory": inventory
    }

@app.post("/aircraft/ground/{tail_number}")
async def ground_aircraft(tail_number: str, reason: str = "Maintenance Required"):
    """Mark an aircraft as grounded"""
    result = await update_aircraft_status(tail_number, "Grounded")
    if result:
        return {"success": True, "message": f"Aircraft {tail_number.upper()} grounded: {reason}"}
    raise HTTPException(status_code=404, detail="Aircraft not found")

@app.post("/aircraft/clear/{tail_number}")
async def clear_aircraft(tail_number: str):
    """Mark an aircraft as flight ready"""
    result = await update_aircraft_status(tail_number, "Flight Ready")
    if result:
        return {"success": True, "message": f"Aircraft {tail_number.upper()} cleared for flight"}
    raise HTTPException(status_code=404, detail="Aircraft not found")

# ==========================================
# 7. SERVICE QUEUE ENDPOINTS
# ==========================================

class AddToQueueRequest(BaseModel):
    tail_number: str
    airport_code: str
    departure_time: Optional[str] = None
    priority: Optional[int] = 5

@app.post("/queue/add")
async def add_aircraft_to_queue(
    request: AddToQueueRequest,
    current_user: dict = Depends(get_current_user)
):
    """Add aircraft to service queue"""
    from datetime import datetime
    
    queue_data = {
        "tail_number": request.tail_number,
        "airport_code": request.airport_code or current_user["active_airport"],
        "priority": request.priority
    }
    
    if request.departure_time:
        queue_data["departure_time"] = datetime.fromisoformat(request.departure_time)
    
    result = await add_to_service_queue(queue_data)
    if result:
        return {"success": True, "queue_id": result}
    raise HTTPException(status_code=500, detail="Failed to add to queue")

@app.get("/queue/{airport_code}")
async def get_queue(
    airport_code: str,
    status: Optional[str] = None,
    current_user: dict = Depends(get_current_user)
):
    """Get service queue for an airport"""
    queue = await get_service_queue(airport_code, status)
    return {"airport_code": airport_code.upper(), "queue": queue}

@app.post("/queue/claim/{tail_number}")
async def claim_service(
    tail_number: str,
    current_user: dict = Depends(get_current_user)
):
    """Engineer claims an aircraft for service"""
    result = await update_queue_status(
        tail_number,
        current_user["active_airport"],
        "in_progress",
        current_user["employee_id"]
    )
    if result:
        return {"success": True, "message": f"Service claimed for {tail_number.upper()}"}
    raise HTTPException(status_code=404, detail="Aircraft not in queue")

@app.post("/queue/complete/{tail_number}")
async def complete_service_queue(
    tail_number: str,
    current_user: dict = Depends(get_current_user)
):
    """Mark service as completed in queue"""
    result = await update_queue_status(
        tail_number,
        current_user["active_airport"],
        "completed",
        current_user["employee_id"]
    )
    if result:
        return {"success": True, "message": f"Service completed for {tail_number.upper()}"}
    raise HTTPException(status_code=404, detail="Aircraft not found in queue")

@app.get("/queue/my-active")
async def get_my_active_service(current_user: dict = Depends(get_current_user)):
    """Get engineer's current active service"""
    active = await get_engineer_active_service(
        current_user["employee_id"],
        current_user["active_airport"]
    )
    if active:
        active["_id"] = str(active["_id"])
        return {"has_active": True, "service": active}
    return {"has_active": False}

# ==========================================
# 8. ROLE-BASED LOGS ENDPOINT
# ==========================================

@app.get("/logs/airport/{airport_code}")
async def get_airport_logs(
    airport_code: str,
    limit: int = 50,
    current_user: dict = Depends(get_current_user)
):
    """Get maintenance logs (role-filtered)"""
    logs = await get_logs_by_role(
        airport_code,
        current_user["role"],
        current_user["employee_id"],
        limit
    )
    return {
        "airport_code": airport_code.upper(),
        "role": current_user["role"],
        "logs": logs,
        "total": len(logs)
    }

@app.get("/stats/{airport_code}")
async def get_stats(
    airport_code: str,
    current_user: dict = Depends(get_current_user)
):
    """Get airport statistics (enhanced for managers)"""
    stats = await get_airport_stats(airport_code)
    inventory = await get_airport_inventory(airport_code)
    
    response = {
        "airport_code": airport_code.upper(),
        "stats": stats
    }
    
    # Only managers see inventory details
    if current_user["role"] == "manager":
        response["inventory"] = inventory
    
    return response

# ==========================================
# 9. APPROVAL WORKFLOW ENDPOINTS (Manager Only)
# ==========================================

class ApprovalRequest(BaseModel):
    approved: bool
    remarks: Optional[str] = None

@app.get("/approvals/pending/{airport_code}")
async def get_pending_approvals_endpoint(
    airport_code: str,
    current_user: dict = Depends(require_manager)
):
    """Get all pending maintenance approvals (Manager only)"""
    pending = await get_pending_approvals(airport_code)
    return {
        "airport_code": airport_code.upper(),
        "pending_count": len(pending),
        "pending_logs": pending
    }

@app.post("/approvals/review/{log_id}")
async def review_maintenance_log(
    log_id: str,
    request: ApprovalRequest,
    current_user: dict = Depends(require_manager)
):
    """Approve or reject a maintenance log (Manager only)"""
    result = await approve_maintenance_log(
        log_id,
        current_user["employee_id"],
        request.approved,
        request.remarks
    )
    
    if result:
        status = "approved" if request.approved else "rejected"
        
        # Create rejection alert for engineer if rejected
        if not request.approved and result.get("engineer_id"):
            await create_rejection_alert(
                engineer_id=result.get("engineer_id"),
                aircraft=result.get("tail_number", "Unknown"),
                remarks=request.remarks or "No remarks provided",
                airport_code=current_user["active_airport"],
                manager_name=current_user["name"]
            )
        
        return {
            "success": True,
            "message": f"Log {status}",
            "log_id": log_id,
            "reviewed_by": current_user["employee_id"]
        }
    raise HTTPException(status_code=404, detail="Log not found")

@app.get("/approvals/history/{airport_code}")
async def get_approval_history_endpoint(
    airport_code: str,
    limit: int = 50,
    current_user: dict = Depends(require_manager)
):
    """Get approval history for an airport (Manager only)"""
    history = await get_approval_history(airport_code, None, limit)
    return {
        "airport_code": airport_code.upper(),
        "history": history,
        "total": len(history)
    }

# ==========================================
# 10. SHIFT MANAGEMENT ENDPOINTS
# ==========================================

class SetShiftRequest(BaseModel):
    shift: str  # "day" or "night"

@app.get("/shift/current")
async def get_current_shift_endpoint(authorization: str = Header(None)):
    """Get current shift (auto-detected or manual)"""
    if authorization:
        token = authorization.replace("Bearer ", "")
        shift = await get_session_shift(token)
    else:
        shift = get_current_shift()
    
    return {
        "shift": shift,
        "auto_detected": get_current_shift()
    }

@app.post("/shift/set")
async def set_shift(
    request: SetShiftRequest,
    authorization: str = Header(None)
):
    """Manually set shift for current session"""
    if not authorization:
        raise HTTPException(status_code=401, detail="Not authenticated")
    
    token = authorization.replace("Bearer ", "")
    result = await set_session_shift(token, request.shift)
    
    if not result["success"]:
        raise HTTPException(status_code=400, detail=result["error"])
    
    return result

@app.get("/shift/stats/{airport_code}")
async def get_shift_stats_endpoint(
    airport_code: str,
    shift: Optional[str] = None,
    current_user: dict = Depends(require_manager)
):
    """Get shift-based statistics (Manager only)"""
    stats = await get_shift_stats(airport_code, shift)
    return {
        "airport_code": airport_code.upper(),
        "shift_filter": shift,
        "shift_stats": stats
    }

# ==========================================
# 11. ENGINEER PERFORMANCE ANALYTICS (Manager Only)
# ==========================================

@app.get("/analytics/engineers/{airport_code}")
async def get_engineer_performance_endpoint(
    airport_code: str,
    days: int = 7,
    current_user: dict = Depends(require_manager)
):
    """Get engineer performance metrics (Manager only)"""
    performance = await get_engineer_performance(airport_code, days)
    return {
        "airport_code": airport_code.upper(),
        "period_days": days,
        "engineers": performance
    }

@app.get("/team/engineers")
async def get_team_engineers(
    current_user: dict = Depends(require_manager)
):
    """Get all engineers at current airport (Manager only)"""
    engineers = await get_all_engineers(current_user["active_airport"])
    return {
        "airport_code": current_user["active_airport"],
        "engineers": engineers,
        "count": len(engineers)
    }

@app.post("/team/deactivate/{employee_id}")
async def deactivate_engineer(
    employee_id: str,
    current_user: dict = Depends(require_manager)
):
    """Deactivate an engineer account (Manager only)"""
    result = await deactivate_user(
        current_user["employee_id"],
        employee_id
    )
    
    if not result["success"]:
        raise HTTPException(status_code=400, detail=result["error"])
    
    return result


# ==========================================
# ENHANCED ANALYTICS ENDPOINTS
# ==========================================

@app.get("/analytics/fleet-health")
async def fleet_health(current_user: dict = Depends(get_current_user)):
    """Get fleet health overview for the active airport"""
    if not current_user.get("active_airport"):
        raise HTTPException(status_code=400, detail="No active airport set")
    
    health_data = await get_fleet_health_overview(current_user["active_airport"])
    return {
        "airport_code": current_user["active_airport"],
        "fleet_health": health_data
    }


@app.get("/analytics/consumables")
async def consumables_trends(
    days: int = 30,
    current_user: dict = Depends(get_current_user)
):
    """Get consumables usage trends"""
    if not current_user.get("active_airport"):
        raise HTTPException(status_code=400, detail="No active airport set")
    
    trends = await get_consumables_trends(current_user["active_airport"], days)
    return {
        "airport_code": current_user["active_airport"],
        "trends": trends
    }


@app.get("/analytics/service-frequency")
async def service_frequency(
    days: int = 30,
    current_user: dict = Depends(get_current_user)
):
    """Get service frequency by aircraft"""
    if not current_user.get("active_airport"):
        raise HTTPException(status_code=400, detail="No active airport set")
    
    frequency = await get_service_frequency_by_aircraft(
        current_user["active_airport"], days
    )
    return {
        "airport_code": current_user["active_airport"],
        "aircraft_frequency": frequency,
        "period_days": days
    }


@app.get("/analytics/weekly-summary")
async def weekly_summary(current_user: dict = Depends(get_current_user)):
    """Get weekly summary with trend comparison"""
    if not current_user.get("active_airport"):
        raise HTTPException(status_code=400, detail="No active airport set")
    
    summary = await get_weekly_summary(current_user["active_airport"])
    return {
        "airport_code": current_user["active_airport"],
        "summary": summary
    }


@app.get("/analytics/shift-breakdown")
async def shift_breakdown(
    days: int = 7,
    current_user: dict = Depends(get_current_user)
):
    """Get service breakdown by shift"""
    if not current_user.get("active_airport"):
        raise HTTPException(status_code=400, detail="No active airport set")
    
    shift_data = await get_shift_analytics(current_user["active_airport"], days)
    return {
        "airport_code": current_user["active_airport"],
        "shifts": shift_data,
        "period_days": days
    }


@app.get("/analytics/dashboard")
async def analytics_dashboard(current_user: dict = Depends(get_current_user)):
    """Get comprehensive analytics dashboard data"""
    if not current_user.get("active_airport"):
        raise HTTPException(status_code=400, detail="No active airport set")
    
    airport = current_user["active_airport"]
    
    # Gather all analytics data in parallel
    fleet_health = await get_fleet_health_overview(airport)
    weekly = await get_weekly_summary(airport)
    consumables = await get_consumables_trends(airport, 7)
    shift_data = await get_shift_analytics(airport, 7)
    top_aircraft = await get_service_frequency_by_aircraft(airport, 7)
    
    return {
        "airport_code": airport,
        "generated_at": datetime.utcnow().isoformat(),
        "fleet_health": {
            "healthy": fleet_health["healthy"],
            "due_soon": fleet_health["due_soon"],
            "overdue": fleet_health["overdue"],
            "total_tracked": fleet_health["total_tracked"]
        },
        "weekly_summary": weekly,
        "consumables_7d": consumables["totals"],
        "shift_breakdown": shift_data,
        "top_serviced_aircraft": top_aircraft[:5]
    }


# ==========================================
# ALERTS & NOTIFICATIONS ENDPOINTS
# ==========================================

@app.get("/alerts")
async def get_alerts(
    include_read: bool = False,
    current_user: dict = Depends(get_current_user)
):
    """Get all alerts for the current user"""
    if not current_user.get("active_airport"):
        raise HTTPException(status_code=400, detail="No active airport set")
    
    alerts = await get_user_alerts(
        current_user["employee_id"],
        current_user["active_airport"],
        include_read
    )
    
    unread = await get_unread_count(
        current_user["employee_id"],
        current_user["active_airport"]
    )
    
    return {
        "alerts": alerts,
        "unread_count": unread,
        "total": len(alerts)
    }


@app.get("/alerts/count")
async def alert_count(current_user: dict = Depends(get_current_user)):
    """Get unread alert count"""
    if not current_user.get("active_airport"):
        return {"unread_count": 0}
    
    count = await get_unread_count(
        current_user["employee_id"],
        current_user["active_airport"]
    )
    
    return {"unread_count": count}


@app.post("/alerts/{alert_id}/read")
async def read_alert(
    alert_id: str,
    current_user: dict = Depends(get_current_user)
):
    """Mark a specific alert as read"""
    success = await mark_alert_read(alert_id, current_user["employee_id"])
    
    if not success:
        raise HTTPException(status_code=404, detail="Alert not found")
    
    return {"success": True, "message": "Alert marked as read"}


@app.post("/alerts/read-all")
async def read_all_alerts(current_user: dict = Depends(get_current_user)):
    """Mark all alerts as read"""
    if not current_user.get("active_airport"):
        raise HTTPException(status_code=400, detail="No active airport set")
    
    count = await mark_all_alerts_read(
        current_user["employee_id"],
        current_user["active_airport"]
    )
    
    return {"success": True, "marked_read": count}


@app.post("/alerts/generate")
async def trigger_system_alerts(current_user: dict = Depends(get_current_user)):
    """Generate system alerts based on current conditions"""
    if not current_user.get("active_airport"):
        raise HTTPException(status_code=400, detail="No active airport set")
    
    generated = await generate_system_alerts(current_user["active_airport"])
    
    return {
        "success": True,
        "alerts_generated": len(generated),
        "alert_ids": generated
    }


class CreateAlertRequest(BaseModel):
    alert_type: str
    severity: str = "info"
    title: str
    message: str
    target_user: Optional[str] = None


@app.post("/alerts/create")
async def create_custom_alert(
    request: CreateAlertRequest,
    current_user: dict = Depends(require_manager)
):
    """Create a custom alert (Manager only)"""
    if not current_user.get("active_airport"):
        raise HTTPException(status_code=400, detail="No active airport set")
    
    alert_id = await create_alert(
        alert_type=request.alert_type,
        severity=request.severity,
        title=request.title,
        message=request.message,
        airport_code=current_user["active_airport"],
        target_user=request.target_user
    )
    
    return {"success": True, "alert_id": alert_id}


# ==========================================
# MAINTENANCE TIMELINE ENDPOINTS
# ==========================================

@app.get("/aircraft/timeline/{tail_number}")
async def aircraft_timeline(
    tail_number: str,
    limit: int = 50,
    current_user: dict = Depends(get_current_user)
):
    """Get detailed maintenance timeline for an aircraft"""
    timeline_data = await get_aircraft_timeline(tail_number, limit)
    
    return {
        "success": True,
        **timeline_data
    }