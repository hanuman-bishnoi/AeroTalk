from motor.motor_asyncio import AsyncIOMotorClient
from pydantic import BaseModel
from typing import Optional, List
from datetime import datetime, timedelta
import hashlib

# 1. MongoDB Connection
MONGO_DETAILS = "mongodb://localhost:27017"  # Default for Compass
client = AsyncIOMotorClient(MONGO_DETAILS)
database = client.AeroTalkDB

# Collections
aircraft_collection = database.get_collection("aircraft_registry")
logs_collection = database.get_collection("maintenance_logs")
inventory_collection = database.get_collection("airport_inventory")
alerts_collection = database.get_collection("alerts")

# 2. Data Models (Schemas)
class AircraftSchema(BaseModel):
    tail_number: str
    model_type: str
    age: int
    sfc_base: float
    total_flight_hours: Optional[int] = 0
    status: Optional[str] = "Flight Ready"  # Flight Ready / Grounded
    last_serviced_airport: Optional[str] = None

class MaintenanceLogSchema(BaseModel):
    tail_number: str
    airport_code: str
    engineer_id: str
    timestamp: datetime
    service_details: dict  # fuel, oil, hyd, etc.
    digital_signature: str  # SHA-256 hash
    oil_topped_up: bool = False

class InventorySchema(BaseModel):
    airport_code: str
    fuel_kg: float
    engine_oil_qt: float
    hydraulic_fluid_qt: float
    oxygen_psi: float
    apu_oil_qt: float
    idg_oil_qt: float
    last_updated: datetime

class AlertSchema(BaseModel):
    alert_type: str  # oil_critical, service_due, inventory_low, approval_pending, rejection
    severity: str    # critical, warning, info
    title: str
    message: str
    airport_code: str
    target_user: Optional[str] = None  # specific user or None for all
    related_id: Optional[str] = None   # aircraft/log ID
    created_at: datetime
    read: bool = False
    read_at: Optional[datetime] = None

# 3. Aircraft Registry Functions
async def search_aircraft(tail_no: str):
    """Search for aircraft by tail number"""
    aircraft = await aircraft_collection.find_one({"tail_number": tail_no.upper()})
    if aircraft:
        aircraft["_id"] = str(aircraft["_id"])
        return aircraft
    return None

async def autocomplete_aircraft(query: str, limit: int = 10):
    """Get autocomplete suggestions for tail numbers"""
    if not query or len(query) < 1:
        return []
    
    # Case-insensitive prefix match
    pattern = f"^{query.upper()}"
    cursor = aircraft_collection.find(
        {"tail_number": {"$regex": pattern}},
        {"tail_number": 1, "model_type": 1, "status": 1}
    ).limit(limit)
    
    results = []
    async for doc in cursor:
        results.append({
            "tail_number": doc["tail_number"],
            "model_type": doc.get("model_type", "Unknown"),
            "status": doc.get("status", "Unknown")
        })
    return results

async def register_aircraft(aircraft_data: dict):
    """Register a new aircraft"""
    aircraft_data["tail_number"] = aircraft_data["tail_number"].upper()
    aircraft_data["status"] = "Flight Ready"
    aircraft_data["created_at"] = datetime.utcnow()
    result = await aircraft_collection.insert_one(aircraft_data)
    return str(result.inserted_id) if result.inserted_id else None

async def update_aircraft_status(tail_no: str, status: str, airport_code: str = None):
    """Update aircraft status and last serviced airport"""
    update_data = {"status": status}
    if airport_code:
        update_data["last_serviced_airport"] = airport_code
    result = await aircraft_collection.update_one(
        {"tail_number": tail_no.upper()},
        {"$set": update_data}
    )
    return result.modified_count > 0

# 4. Maintenance Log Functions
def generate_signature(engineer_id: str, tail_no: str, timestamp: str, service_details: str) -> str:
    """Generate SHA-256 digital signature for maintenance log"""
    payload = f"{engineer_id}:{tail_no}:{timestamp}:{service_details}"
    return hashlib.sha256(payload.encode()).hexdigest()

async def save_maintenance_log(log_data: dict):
    """Save a maintenance service log with digital signature"""
    timestamp = datetime.utcnow()
    signature = generate_signature(
        log_data["engineer_id"],
        log_data["tail_number"],
        timestamp.isoformat(),
        str(log_data["service_details"])
    )
    
    log_entry = {
        "tail_number": log_data["tail_number"].upper(),
        "airport_code": log_data["airport_code"].upper(),
        "engineer_id": log_data["engineer_id"],
        "timestamp": timestamp,
        "service_details": log_data["service_details"],
        "digital_signature": signature,
        "oil_topped_up": log_data.get("oil_topped_up", False)
    }
    
    result = await logs_collection.insert_one(log_entry)
    return {"log_id": str(result.inserted_id), "signature": signature}

async def get_maintenance_logs(tail_no: str, limit: int = 10):
    """Get recent maintenance logs for an aircraft"""
    cursor = logs_collection.find(
        {"tail_number": tail_no.upper()}
    ).sort("timestamp", -1).limit(limit)
    
    logs = []
    async for log in cursor:
        log["_id"] = str(log["_id"])
        logs.append(log)
    return logs


async def get_aircraft_timeline(tail_no: str, limit: int = 50):
    """Get detailed maintenance timeline for an aircraft"""
    cursor = logs_collection.find(
        {"tail_number": tail_no.upper()}
    ).sort("timestamp", -1).limit(limit)
    
    timeline = []
    async for log in cursor:
        # Format timeline entry
        entry = {
            "_id": str(log["_id"]),
            "timestamp": log["timestamp"].isoformat() if isinstance(log["timestamp"], datetime) else log["timestamp"],
            "airport_code": log.get("airport_code", "N/A"),
            "engineer_id": log.get("engineer_id", "Unknown"),
            "engineer_name": log.get("engineer_name", "Unknown"),
            "shift": log.get("shift", "N/A"),
            "approval_status": log.get("approval_status", "N/A"),
            "oil_topped_up": log.get("oil_topped_up", False),
            "service_details": log.get("service_details", {}),
            "digital_signature": log.get("digital_signature", "")[:16] + "..."  # Truncate for display
        }
        
        # Calculate consumables summary from service_details structure
        details = log.get("service_details", {})
        entry["consumables_summary"] = {
            "fuel": details.get("fuel", {}).get("quantity_kg", details.get("fuel", {}).get("quantity", 0)),
            "oil": details.get("engine_oil", {}).get("qt_needed", details.get("engine_oil", {}).get("liters_needed", 0)),
            "hydraulic": details.get("hydraulic", {}).get("quantity_qt", details.get("hydraulic", {}).get("pressure", 0)),
            "oxygen": details.get("oxygen", {}).get("pressure_psi", details.get("oxygen", {}).get("quantity", 0)),
            "apu_oil": details.get("apu_idg_oil", {}).get("apu_qt", details.get("apu_idg_oil", {}).get("apu_liters", 0)),
            "idg_oil": details.get("apu_idg_oil", {}).get("idg_qt", 0),
            "water": details.get("water_waste", {}).get("water_needed", 0)
        }
        
        timeline.append(entry)
    
    # Calculate statistics
    total_services = len(timeline)
    airports_visited = list(set(e["airport_code"] for e in timeline))
    engineers_serviced = list(set(e["engineer_id"] for e in timeline))
    oil_compliance = sum(1 for e in timeline if e["oil_topped_up"]) / max(total_services, 1) * 100
    
    return {
        "tail_number": tail_no.upper(),
        "total_services": total_services,
        "airports_visited": airports_visited,
        "unique_engineers": len(engineers_serviced),
        "oil_compliance_rate": round(oil_compliance, 1),
        "timeline": timeline
    }

async def check_oil_alert(tail_no: str) -> bool:
    """Check if aircraft skipped oil top-up in last 3 logs - returns True for RED ALERT"""
    logs = await get_maintenance_logs(tail_no, limit=3)
    if len(logs) < 3:
        return False
    
    # If all 3 recent logs have oil_topped_up = False, trigger alert
    skipped_count = sum(1 for log in logs if not log.get("oil_topped_up", False))
    return skipped_count >= 3

# 5. Inventory Functions
async def get_airport_inventory(airport_code: str):
    """Get current inventory for an airport"""
    inventory = await inventory_collection.find_one({"airport_code": airport_code.upper()})
    if inventory:
        inventory["_id"] = str(inventory["_id"])
        return inventory
    return None

async def initialize_airport_inventory(airport_code: str):
    """Initialize inventory for a new airport with default values"""
    default_inventory = {
        "airport_code": airport_code.upper(),
        "fuel_kg": 500000,
        "engine_oil_qt": 5283,
        "hydraulic_fluid_qt": 3170,
        "oxygen_psi": 200000,
        "apu_oil_qt": 2113,
        "idg_oil_qt": 1585,
        "last_updated": datetime.utcnow()
    }
    result = await inventory_collection.insert_one(default_inventory)
    return str(result.inserted_id) if result.inserted_id else None

async def deduct_inventory(airport_code: str, consumables: dict):
    """Deduct predicted consumables from airport inventory"""
    inventory = await get_airport_inventory(airport_code)
    if not inventory:
        await initialize_airport_inventory(airport_code)
        inventory = await get_airport_inventory(airport_code)
    
    update_fields = {}
    if "fuel" in consumables:
        update_fields["fuel_kg"] = inventory.get("fuel_kg", inventory.get("fuel_liters", 0)) - consumables["fuel"]
    if "engine_oil" in consumables:
        update_fields["engine_oil_qt"] = inventory.get("engine_oil_qt", inventory.get("engine_oil_liters", 0)) - consumables["engine_oil"]
    if "hydraulic" in consumables:
        update_fields["hydraulic_fluid_qt"] = inventory.get("hydraulic_fluid_qt", inventory.get("hydraulic_fluid_liters", 0)) - consumables["hydraulic"]
    if "oxygen" in consumables:
        update_fields["oxygen_psi"] = inventory.get("oxygen_psi", inventory.get("oxygen_liters", 0)) - consumables["oxygen"]
    if "apu_oil" in consumables:
        update_fields["apu_oil_qt"] = inventory.get("apu_oil_qt", 0) - consumables["apu_oil"]
    if "idg_oil" in consumables:
        update_fields["idg_oil_qt"] = inventory.get("idg_oil_qt", 0) - consumables["idg_oil"]
    
    update_fields["last_updated"] = datetime.utcnow()
    
    await inventory_collection.update_one(
        {"airport_code": airport_code.upper()},
        {"$set": update_fields}
    )
    return True

# 6. Airport Dashboard Functions
async def get_aircraft_at_airport(airport_code: str):
    """Get all aircraft last serviced at a specific airport"""
    cursor = aircraft_collection.find({"last_serviced_airport": airport_code.upper()})
    aircraft_list = []
    async for aircraft in cursor:
        aircraft["_id"] = str(aircraft["_id"])
        # Check for red alerts
        aircraft["red_alert"] = await check_oil_alert(aircraft["tail_number"])
        aircraft_list.append(aircraft)
    return aircraft_list

async def get_airport_service_summary(airport_code: str):
    """Get summary of services performed at an airport"""
    pipeline = [
        {"$match": {"airport_code": airport_code.upper()}},
        {"$group": {
            "_id": "$airport_code",
            "total_services": {"$sum": 1},
            "last_service": {"$max": "$timestamp"}
        }}
    ]
    cursor = logs_collection.aggregate(pipeline)
    result = await cursor.to_list(length=1)
    return result[0] if result else None

# 7. Service Queue Functions
service_queue_collection = database.get_collection("service_queue")

async def add_to_service_queue(queue_data: dict):
    """Add aircraft to service queue"""
    queue_entry = {
        "tail_number": queue_data["tail_number"].upper(),
        "airport_code": queue_data["airport_code"].upper(),
        "arrival_time": queue_data.get("arrival_time", datetime.utcnow()),
        "departure_time": queue_data.get("departure_time"),
        "status": "pending",  # pending, in_progress, completed
        "assigned_engineer": queue_data.get("assigned_engineer"),
        "priority": queue_data.get("priority", 5),  # 1 = highest
        "created_at": datetime.utcnow()
    }
    result = await service_queue_collection.insert_one(queue_entry)
    return str(result.inserted_id) if result.inserted_id else None

async def get_service_queue(airport_code: str, status: str = None):
    """Get service queue for an airport"""
    query = {"airport_code": airport_code.upper()}
    if status:
        query["status"] = status
    
    cursor = service_queue_collection.find(query).sort([
        ("priority", 1),
        ("departure_time", 1),
        ("arrival_time", 1)
    ])
    
    queue = []
    async for item in cursor:
        item["_id"] = str(item["_id"])
        # Get aircraft details
        aircraft = await search_aircraft(item["tail_number"])
        if aircraft:
            item["aircraft_details"] = {
                "model_type": aircraft.get("model_type"),
                "age": aircraft.get("age"),
                "red_alert": await check_oil_alert(item["tail_number"])
            }
        queue.append(item)
    
    return queue

async def update_queue_status(tail_number: str, airport_code: str, status: str, engineer_id: str = None):
    """Update queue item status"""
    update_data = {"status": status}
    if engineer_id:
        update_data["assigned_engineer"] = engineer_id
    if status == "in_progress":
        update_data["started_at"] = datetime.utcnow()
    if status == "completed":
        update_data["completed_at"] = datetime.utcnow()
    
    result = await service_queue_collection.update_one(
        {"tail_number": tail_number.upper(), "airport_code": airport_code.upper(), "status": {"$ne": "completed"}},
        {"$set": update_data}
    )
    return result.modified_count > 0

async def get_engineer_active_service(engineer_id: str, airport_code: str):
    """Get engineer's current active service"""
    return await service_queue_collection.find_one({
        "assigned_engineer": engineer_id,
        "airport_code": airport_code.upper(),
        "status": "in_progress"
    })

# 8. Role-based Log Access
async def get_logs_by_role(airport_code: str, role: str, engineer_id: str = None, limit: int = 50):
    """Get maintenance logs based on user role"""
    query = {"airport_code": airport_code.upper()}
    
    # Engineers can only see their own logs
    if role == "engineer" and engineer_id:
        query["engineer_id"] = engineer_id
    
    cursor = logs_collection.find(query).sort("timestamp", -1).limit(limit)
    
    logs = []
    async for log in cursor:
        log["_id"] = str(log["_id"])
        logs.append(log)
    
    return logs

async def get_airport_stats(airport_code: str):
    """Get comprehensive stats for airport dashboard"""
    # Count services today
    today_start = datetime.utcnow().replace(hour=0, minute=0, second=0, microsecond=0)
    
    today_services = await logs_collection.count_documents({
        "airport_code": airport_code.upper(),
        "timestamp": {"$gte": today_start}
    })
    
    # Queue counts
    pending_count = await service_queue_collection.count_documents({
        "airport_code": airport_code.upper(),
        "status": "pending"
    })
    
    in_progress_count = await service_queue_collection.count_documents({
        "airport_code": airport_code.upper(),
        "status": "in_progress"
    })
    
    # Pending approvals
    pending_approvals = await logs_collection.count_documents({
        "airport_code": airport_code.upper(),
        "approval_status": "pending"
    })
    
    # Aircraft with red alerts
    all_aircraft = await get_aircraft_at_airport(airport_code)
    red_alert_count = sum(1 for a in all_aircraft if a.get("red_alert"))
    
    return {
        "services_today": today_services,
        "queue_pending": pending_count,
        "queue_in_progress": in_progress_count,
        "red_alerts": red_alert_count,
        "total_aircraft": len(all_aircraft),
        "pending_approvals": pending_approvals
    }

# 9. Approval Workflow Functions

async def save_maintenance_log_v2(log_data: dict):
    """Save maintenance log with approval status (Enterprise v2)"""
    timestamp = datetime.utcnow()
    signature = generate_signature(
        log_data["engineer_id"],
        log_data["tail_number"],
        timestamp.isoformat(),
        str(log_data["service_details"])
    )
    
    log_entry = {
        "tail_number": log_data["tail_number"].upper(),
        "airport_code": log_data["airport_code"].upper(),
        "engineer_id": log_data["engineer_id"],
        "engineer_name": log_data.get("engineer_name", ""),
        "shift": log_data.get("shift", "day"),  # day, night
        "timestamp": timestamp,
        "service_details": log_data["service_details"],
        "digital_signature": signature,
        "oil_topped_up": log_data.get("oil_topped_up", False),
        # Approval fields
        "approval_status": "pending",  # pending, approved, rejected
        "approved_by": None,
        "approval_timestamp": None,
        "approval_remarks": None
    }
    
    result = await logs_collection.insert_one(log_entry)
    return {"log_id": str(result.inserted_id), "signature": signature}

async def get_pending_approvals(airport_code: str, limit: int = 50):
    """Get logs pending manager approval"""
    cursor = logs_collection.find({
        "airport_code": airport_code.upper(),
        "approval_status": "pending"
    }).sort("timestamp", -1).limit(limit)
    
    logs = []
    async for log in cursor:
        log["_id"] = str(log["_id"])
        logs.append(log)
    return logs

async def approve_maintenance_log(log_id: str, manager_id: str, approved: bool, remarks: str = None):
    """Approve or reject a maintenance log"""
    from bson import ObjectId
    
    # First get the log to return details
    log = await logs_collection.find_one({"_id": ObjectId(log_id)})
    if not log:
        return None
    
    update_data = {
        "approval_status": "approved" if approved else "rejected",
        "approved_by": manager_id,
        "approval_timestamp": datetime.utcnow(),
        "approval_remarks": remarks
    }
    
    result = await logs_collection.update_one(
        {"_id": ObjectId(log_id)},
        {"$set": update_data}
    )
    
    if result.modified_count > 0:
        return {
            "success": True,
            "engineer_id": log.get("engineer_id"),
            "tail_number": log.get("tail_number"),
            "airport_code": log.get("airport_code")
        }
    return None

async def get_approval_history(airport_code: str, manager_id: str = None, limit: int = 50):
    """Get approval history for managers"""
    query = {
        "airport_code": airport_code.upper(),
        "approval_status": {"$in": ["approved", "rejected"]}
    }
    if manager_id:
        query["approved_by"] = manager_id
    
    cursor = logs_collection.find(query).sort("approval_timestamp", -1).limit(limit)
    
    logs = []
    async for log in cursor:
        log["_id"] = str(log["_id"])
        logs.append(log)
    return logs

# 10. Shift Analytics

async def get_shift_stats(airport_code: str, shift: str = None):
    """Get statistics by shift"""
    today_start = datetime.utcnow().replace(hour=0, minute=0, second=0, microsecond=0)
    
    match_query = {
        "airport_code": airport_code.upper(),
        "timestamp": {"$gte": today_start}
    }
    if shift:
        match_query["shift"] = shift
    
    pipeline = [
        {"$match": match_query},
        {"$group": {
            "_id": "$shift",
            "services": {"$sum": 1},
            "oil_topped": {"$sum": {"$cond": ["$oil_topped_up", 1, 0]}},
            "approved": {"$sum": {"$cond": [{"$eq": ["$approval_status", "approved"]}, 1, 0]}},
            "rejected": {"$sum": {"$cond": [{"$eq": ["$approval_status", "rejected"]}, 1, 0]}},
            "pending": {"$sum": {"$cond": [{"$eq": ["$approval_status", "pending"]}, 1, 0]}}
        }}
    ]
    
    cursor = logs_collection.aggregate(pipeline)
    results = await cursor.to_list(length=10)
    
    return {item["_id"]: item for item in results}

async def get_engineer_performance(airport_code: str, days: int = 7):
    """Get engineer performance metrics"""
    start_date = datetime.utcnow() - timedelta(days=days)
    
    pipeline = [
        {"$match": {
            "airport_code": airport_code.upper(),
            "timestamp": {"$gte": start_date}
        }},
        {"$group": {
            "_id": "$engineer_id",
            "total_services": {"$sum": 1},
            "approved": {"$sum": {"$cond": [{"$eq": ["$approval_status", "approved"]}, 1, 0]}},
            "rejected": {"$sum": {"$cond": [{"$eq": ["$approval_status", "rejected"]}, 1, 0]}},
            "pending": {"$sum": {"$cond": [{"$eq": ["$approval_status", "pending"]}, 1, 0]}},
            "oil_compliance": {"$avg": {"$cond": ["$oil_topped_up", 1, 0]}}
        }},
        {"$sort": {"total_services": -1}}
    ]
    
    cursor = logs_collection.aggregate(pipeline)
    results = await cursor.to_list(length=100)
    
    # Calculate approval rate
    for r in results:
        total_reviewed = r["approved"] + r["rejected"]
        r["approval_rate"] = (r["approved"] / total_reviewed * 100) if total_reviewed > 0 else 0
        r["oil_compliance_pct"] = r["oil_compliance"] * 100
    
    return results


# ==========================================
# ENHANCED ANALYTICS FUNCTIONS
# ==========================================

async def get_fleet_health_overview(airport_code: str):
    """Get fleet health overview for an airport"""
    # Get all aircraft that have been serviced at this airport
    pipeline = [
        {"$match": {"airport_code": airport_code.upper()}},
        {"$sort": {"timestamp": -1}},
        {"$group": {
            "_id": "$tail_number",
            "last_service": {"$first": "$timestamp"},
            "total_services": {"$sum": 1},
            "last_oil_status": {"$first": "$oil_topped_up"}
        }}
    ]
    
    cursor = logs_collection.aggregate(pipeline)
    aircraft_list = await cursor.to_list(length=100)
    
    # Categorize by health status
    now = datetime.utcnow()
    fleet_health = {
        "healthy": 0,        # serviced within 7 days
        "due_soon": 0,       # serviced 7-14 days ago
        "overdue": 0,        # serviced > 14 days ago
        "aircraft": []
    }
    
    for ac in aircraft_list:
        days_since = (now - ac["last_service"]).days
        status = "healthy" if days_since <= 7 else "due_soon" if days_since <= 14 else "overdue"
        fleet_health[status] += 1
        fleet_health["aircraft"].append({
            "tail_number": ac["_id"],
            "days_since_service": days_since,
            "status": status,
            "total_services": ac["total_services"],
            "oil_ok": ac["last_oil_status"]
        })
    
    fleet_health["total_tracked"] = len(aircraft_list)
    return fleet_health


async def get_consumables_trends(airport_code: str, days: int = 30):
    """Get consumables usage trends over time"""
    start_date = datetime.utcnow() - timedelta(days=days)
    
    pipeline = [
        {"$match": {
            "airport_code": airport_code.upper(),
            "timestamp": {"$gte": start_date}
        }},
        {"$project": {
            "date": {"$dateToString": {"format": "%Y-%m-%d", "date": "$timestamp"}},
            "fuel": {"$ifNull": ["$service_details.fuel.quantity_kg", "$service_details.fuel.quantity"]},
            "oil": {"$ifNull": ["$service_details.engine_oil.qt_needed", "$service_details.engine_oil.liters_needed"]},
            "hydraulic": {"$ifNull": ["$service_details.hydraulic.quantity_qt", "$service_details.hydraulic.pressure"]},
            "oxygen": {"$ifNull": ["$service_details.oxygen.pressure_psi", "$service_details.oxygen.quantity"]},
            "apu_oil": {"$ifNull": ["$service_details.apu_idg_oil.apu_qt", "$service_details.apu_idg_oil.apu_liters"]},
            "idg_oil": {"$ifNull": ["$service_details.apu_idg_oil.idg_qt", 0]},
            "water": "$service_details.water_waste.water_needed"
        }},
        {"$group": {
            "_id": "$date",
            "total_fuel": {"$sum": {"$ifNull": ["$fuel", 0]}},
            "total_oil": {"$sum": {"$ifNull": ["$oil", 0]}},
            "total_hydraulic": {"$sum": {"$ifNull": ["$hydraulic", 0]}},
            "total_oxygen": {"$sum": {"$ifNull": ["$oxygen", 0]}},
            "total_apu_oil": {"$sum": {"$ifNull": ["$apu_oil", 0]}},
            "total_idg_oil": {"$sum": {"$ifNull": ["$idg_oil", 0]}},
            "total_water": {"$sum": {"$ifNull": ["$water", 0]}},
            "service_count": {"$sum": 1}
        }},
        {"$sort": {"_id": 1}}
    ]
    
    cursor = logs_collection.aggregate(pipeline)
    results = await cursor.to_list(length=100)
    
    # Calculate totals
    totals = {
        "fuel": sum(r["total_fuel"] for r in results),
        "oil": sum(r["total_oil"] for r in results),
        "hydraulic": sum(r["total_hydraulic"] for r in results),
        "oxygen": sum(r["total_oxygen"] for r in results),
        "apu_oil": sum(r["total_apu_oil"] for r in results),
        "idg_oil": sum(r["total_idg_oil"] for r in results),
        "water": sum(r["total_water"] for r in results),
        "services": sum(r["service_count"] for r in results)
    }
    
    return {"daily": results, "totals": totals, "period_days": days}


async def get_service_frequency_by_aircraft(airport_code: str, days: int = 30):
    """Get service frequency ranked by aircraft"""
    start_date = datetime.utcnow() - timedelta(days=days)
    
    pipeline = [
        {"$match": {
            "airport_code": airport_code.upper(),
            "timestamp": {"$gte": start_date}
        }},
        {"$group": {
            "_id": "$tail_number",
            "service_count": {"$sum": 1},
            "last_service": {"$max": "$timestamp"},
            "engineers": {"$addToSet": "$engineer_id"}
        }},
        {"$sort": {"service_count": -1}},
        {"$limit": 20}
    ]
    
    cursor = logs_collection.aggregate(pipeline)
    results = await cursor.to_list(length=20)
    
    # Format results
    for r in results:
        r["engineer_count"] = len(r["engineers"])
        r["engineers"] = r["engineers"][:5]  # Limit to first 5
    
    return results


async def get_weekly_summary(airport_code: str):
    """Get weekly summary statistics"""
    now = datetime.utcnow()
    this_week_start = now - timedelta(days=7)
    last_week_start = now - timedelta(days=14)
    
    # This week
    this_week_count = await logs_collection.count_documents({
        "airport_code": airport_code.upper(),
        "timestamp": {"$gte": this_week_start}
    })
    
    # Last week
    last_week_count = await logs_collection.count_documents({
        "airport_code": airport_code.upper(),
        "timestamp": {"$gte": last_week_start, "$lt": this_week_start}
    })
    
    # Approval stats this week
    approval_pipeline = [
        {"$match": {
            "airport_code": airport_code.upper(),
            "timestamp": {"$gte": this_week_start}
        }},
        {"$group": {
            "_id": "$approval_status",
            "count": {"$sum": 1}
        }}
    ]
    
    cursor = logs_collection.aggregate(approval_pipeline)
    approval_stats = {item["_id"]: item["count"] for item in await cursor.to_list(length=10)}
    
    # Calculate trend
    if last_week_count > 0:
        trend_pct = ((this_week_count - last_week_count) / last_week_count) * 100
    else:
        trend_pct = 100 if this_week_count > 0 else 0
    
    return {
        "this_week_services": this_week_count,
        "last_week_services": last_week_count,
        "trend_percentage": round(trend_pct, 1),
        "trend_direction": "up" if trend_pct > 0 else "down" if trend_pct < 0 else "stable",
        "approved": approval_stats.get("approved", 0),
        "pending": approval_stats.get("pending", 0),
        "rejected": approval_stats.get("rejected", 0)
    }


async def get_shift_analytics(airport_code: str, days: int = 7):
    """Get analytics by shift (day vs night)"""
    start_date = datetime.utcnow() - timedelta(days=days)
    
    pipeline = [
        {"$match": {
            "airport_code": airport_code.upper(),
            "timestamp": {"$gte": start_date}
        }},
        {"$group": {
            "_id": {"$ifNull": ["$shift", "unknown"]},
            "count": {"$sum": 1},
            "engineers": {"$addToSet": "$engineer_id"}
        }}
    ]
    
    cursor = logs_collection.aggregate(pipeline)
    results = await cursor.to_list(length=10)
    
    shift_data = {}
    for r in results:
        shift_data[r["_id"]] = {
            "services": r["count"],
            "unique_engineers": len(r["engineers"])
        }
    
    return shift_data


# ==========================================
# ALERTS & NOTIFICATIONS FUNCTIONS
# ==========================================

async def create_alert(
    alert_type: str,
    severity: str,
    title: str,
    message: str,
    airport_code: str,
    target_user: str = None,
    related_id: str = None
):
    """Create a new alert/notification"""
    alert_doc = {
        "alert_type": alert_type,
        "severity": severity,
        "title": title,
        "message": message,
        "airport_code": airport_code.upper(),
        "target_user": target_user,
        "related_id": related_id,
        "created_at": datetime.utcnow(),
        "read": False,
        "read_at": None
    }
    
    result = await alerts_collection.insert_one(alert_doc)
    return str(result.inserted_id) if result.inserted_id else None


async def get_user_alerts(employee_id: str, airport_code: str, include_read: bool = False):
    """Get alerts for a specific user at an airport"""
    query = {
        "airport_code": airport_code.upper(),
        "$or": [
            {"target_user": employee_id},
            {"target_user": None}  # Broadcast alerts
        ]
    }
    
    if not include_read:
        query["read"] = False
    
    cursor = alerts_collection.find(query).sort("created_at", -1).limit(50)
    alerts = await cursor.to_list(length=50)
    
    for alert in alerts:
        alert["_id"] = str(alert["_id"])
    
    return alerts


async def mark_alert_read(alert_id: str, employee_id: str):
    """Mark an alert as read"""
    from bson import ObjectId
    from bson.errors import InvalidId

    id_filters = [{"_id": alert_id}]
    try:
        id_filters.insert(0, {"_id": ObjectId(alert_id)})
    except InvalidId:
        pass

    result = await alerts_collection.update_one(
        {
            "$and": [
                {"$or": id_filters},
                {
                    "$or": [
                        {"target_user": employee_id},
                        {"target_user": None},
                    ]
                },
            ]
        },
        {"$set": {"read": True, "read_at": datetime.utcnow(), "read_by": employee_id}}
    )

    # Consider an already-read alert as successful so client actions remain idempotent.
    return result.matched_count > 0


async def mark_all_alerts_read(employee_id: str, airport_code: str):
    """Mark all alerts as read for a user"""
    result = await alerts_collection.update_many(
        {
            "airport_code": airport_code.upper(),
            "read": False,
            "$or": [
                {"target_user": employee_id},
                {"target_user": None}
            ]
        },
        {"$set": {"read": True, "read_at": datetime.utcnow(), "read_by": employee_id}}
    )
    
    return result.modified_count


async def get_unread_count(employee_id: str, airport_code: str):
    """Get count of unread alerts"""
    count = await alerts_collection.count_documents({
        "airport_code": airport_code.upper(),
        "read": False,
        "$or": [
            {"target_user": employee_id},
            {"target_user": None}
        ]
    })
    
    return count


async def generate_system_alerts(airport_code: str):
    """Generate system alerts based on current conditions"""
    alerts_generated = []
    now = datetime.utcnow()
    
    # 1. Check for low inventory levels
    inventory = await get_airport_inventory(airport_code)
    if inventory:
        thresholds = {
            "fuel_kg": (10000, "Fuel", "KG", "critical"),
            "engine_oil_qt": (50, "Engine Oil", "QT", "critical"),
            "hydraulic_fluid_qt": (30, "Hydraulic Fluid", "QT", "warning"),
            "oxygen_psi": (1000, "Oxygen", "PSI", "warning"),
            "apu_oil_qt": (20, "APU Oil", "QT", "warning"),
            "idg_oil_qt": (20, "IDG Oil", "QT", "warning")
        }
        
        legacy_inventory_map = {
            "fuel_kg": "fuel_liters",
            "engine_oil_qt": "engine_oil_liters",
            "hydraulic_fluid_qt": "hydraulic_fluid_liters",
            "oxygen_psi": "oxygen_liters"
        }

        for field, (threshold, name, unit, severity) in thresholds.items():
            current = inventory.get(field, inventory.get(legacy_inventory_map.get(field, ""), 0))
            if current < threshold:
                # Check if similar alert exists in last 24 hours
                existing = await alerts_collection.find_one({
                    "alert_type": "inventory_low",
                    "airport_code": airport_code.upper(),
                    "title": {"$regex": name},
                    "created_at": {"$gte": datetime.utcnow() - timedelta(hours=24)}
                })
                
                if not existing:
                    alert_id = await create_alert(
                        alert_type="inventory_low",
                        severity=severity,
                        title=f"Low {name} Stock",
                        message=f"{name} level is critically low: {current:.0f} {unit} remaining at {airport_code}",
                        airport_code=airport_code
                    )
                    alerts_generated.append(alert_id)
    
    # 2. Check for pending approvals (for managers)
    pending_count = await logs_collection.count_documents({
        "airport_code": airport_code.upper(),
        "approval_status": "pending"
    })
    
    if pending_count >= 5:
        existing = await alerts_collection.find_one({
            "alert_type": "approval_pending",
            "airport_code": airport_code.upper(),
            "created_at": {"$gte": datetime.utcnow() - timedelta(hours=6)}
        })
        
        if not existing:
            alert_id = await create_alert(
                alert_type="approval_pending",
                severity="warning",
                title="Pending Approvals",
                message=f"{pending_count} maintenance logs awaiting manager approval",
                airport_code=airport_code
            )
            alerts_generated.append(alert_id)
    
    # 3. Check for aircraft with oil alerts
    oil_alerts = await aircraft_collection.count_documents({
        "red_alert": True,
        "last_serviced_airport": airport_code.upper()
    })
    
    if oil_alerts > 0:
        existing = await alerts_collection.find_one({
            "alert_type": "oil_critical",
            "airport_code": airport_code.upper(),
            "created_at": {"$gte": datetime.utcnow() - timedelta(hours=12)}
        })
        
        if not existing:
            alert_id = await create_alert(
                alert_type="oil_critical",
                severity="critical",
                title="Oil Level Critical",
                message=f"{oil_alerts} aircraft at {airport_code} have critical oil levels",
                airport_code=airport_code
            )
            alerts_generated.append(alert_id)
    
    return alerts_generated


async def create_rejection_alert(
    engineer_id: str,
    aircraft: str,
    remarks: str,
    airport_code: str,
    manager_name: str
):
    """Create alert when a log is rejected"""
    return await create_alert(
        alert_type="rejection",
        severity="warning",
        title="Maintenance Log Rejected",
        message=f"Your service log for {aircraft} was rejected by {manager_name}. Reason: {remarks}",
        airport_code=airport_code,
        target_user=engineer_id
    )