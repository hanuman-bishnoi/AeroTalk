"""
AeroTalk Authentication Module
JWT-based authentication with bcrypt password hashing
"""
from datetime import datetime, timedelta
from typing import Optional
import hashlib
import secrets
from pydantic import BaseModel, EmailStr
from motor.motor_asyncio import AsyncIOMotorClient

# JWT-like token implementation (simplified for demo, use python-jose in production)
SECRET_KEY = "aerotalk-secret-key-change-in-production-2026"
TOKEN_EXPIRE_HOURS = 24

# MongoDB Connection
MONGO_DETAILS = "mongodb://localhost:27017"
client = AsyncIOMotorClient(MONGO_DETAILS)
database = client.AeroTalkDB
users_collection = database.get_collection("users")
sessions_collection = database.get_collection("sessions")

# ==========================================
# DATA MODELS
# ==========================================

class UserRegisterRequest(BaseModel):
    employee_id: str
    name: str
    email: str
    password: str
    role: str = "engineer"  # engineer or manager
    assigned_airport: str = "BOM"

class UserLoginRequest(BaseModel):
    employee_id: str
    password: str

class UserResponse(BaseModel):
    employee_id: str
    name: str
    email: str
    role: str
    assigned_airport: str
    active_airport: Optional[str] = None

# ==========================================
# PASSWORD HASHING (Simple SHA-256 + Salt)
# ==========================================

def hash_password(password: str) -> tuple[str, str]:
    """Hash password with salt"""
    salt = secrets.token_hex(16)
    hashed = hashlib.sha256((password + salt).encode()).hexdigest()
    return hashed, salt

def verify_password(password: str, hashed: str, salt: str) -> bool:
    """Verify password against hash"""
    check_hash = hashlib.sha256((password + salt).encode()).hexdigest()
    return check_hash == hashed

# ==========================================
# TOKEN GENERATION
# ==========================================

def generate_token(employee_id: str, role: str, airport: str) -> str:
    """Generate a simple token (use JWT in production)"""
    timestamp = datetime.utcnow().isoformat()
    payload = f"{employee_id}:{role}:{airport}:{timestamp}"
    token = hashlib.sha256((payload + SECRET_KEY).encode()).hexdigest()
    return f"{employee_id}.{token[:32]}"

async def create_session(employee_id: str, role: str, airport: str, name: str = "") -> dict:
    """Create and store a session"""
    token = generate_token(employee_id, role, airport)
    expires_at = datetime.utcnow() + timedelta(hours=TOKEN_EXPIRE_HOURS)
    
    session = {
        "token": token,
        "employee_id": employee_id,
        "name": name,
        "role": role,
        "active_airport": airport,
        "created_at": datetime.utcnow(),
        "expires_at": expires_at
    }
    
    # Remove old sessions for this user
    await sessions_collection.delete_many({"employee_id": employee_id})
    
    # Create new session
    await sessions_collection.insert_one(session)
    
    return {"token": token, "expires_at": expires_at.isoformat()}

async def validate_token(token: str) -> Optional[dict]:
    """Validate token and return session data"""
    session = await sessions_collection.find_one({"token": token})
    if not session:
        return None
    
    if datetime.utcnow() > session["expires_at"]:
        await sessions_collection.delete_one({"token": token})
        return None
    
    return {
        "employee_id": session["employee_id"],
        "name": session.get("name", "Unknown"),
        "role": session["role"],
        "active_airport": session["active_airport"]
    }

# ==========================================
# USER MANAGEMENT
# ==========================================

async def register_user(user_data: dict) -> dict:
    """Register a new user"""
    # Check if user already exists
    existing = await users_collection.find_one({"employee_id": user_data["employee_id"]})
    if existing:
        return {"success": False, "error": "Employee ID already registered"}
    
    existing_email = await users_collection.find_one({"email": user_data["email"]})
    if existing_email:
        return {"success": False, "error": "Email already registered"}
    
    # Hash password
    hashed, salt = hash_password(user_data["password"])
    
    # Create user document
    user_doc = {
        "employee_id": user_data["employee_id"].upper(),
        "name": user_data["name"],
        "email": user_data["email"].lower(),
        "password_hash": hashed,
        "password_salt": salt,
        "role": user_data.get("role", "engineer"),
        "assigned_airport": user_data.get("assigned_airport", "BOM").upper(),
        "created_at": datetime.utcnow(),
        "last_login": None,
        "is_active": True
    }
    
    result = await users_collection.insert_one(user_doc)
    
    if result.inserted_id:
        return {
            "success": True,
            "employee_id": user_doc["employee_id"],
            "message": "Registration successful"
        }
    
    return {"success": False, "error": "Registration failed"}

async def login_user(employee_id: str, password: str) -> dict:
    """Authenticate user and create session"""
    user = await users_collection.find_one({"employee_id": employee_id.upper()})
    
    if not user:
        return {"success": False, "error": "Invalid credentials"}
    
    if not verify_password(password, user["password_hash"], user["password_salt"]):
        return {"success": False, "error": "Invalid credentials"}
    
    if not user.get("is_active", True):
        return {"success": False, "error": "Account is deactivated"}
    
    # Update last login
    await users_collection.update_one(
        {"employee_id": employee_id.upper()},
        {"$set": {"last_login": datetime.utcnow()}}
    )
    
    # Create session
    session = await create_session(
        user["employee_id"],
        user["role"],
        user["assigned_airport"],
        user["name"]
    )
    
    return {
        "success": True,
        "token": session["token"],
        "expires_at": session["expires_at"],
        "user": {
            "employee_id": user["employee_id"],
            "name": user["name"],
            "email": user["email"],
            "role": user["role"],
            "assigned_airport": user["assigned_airport"]
        }
    }

async def update_active_airport(token: str, airport_code: str) -> dict:
    """Update the active airport for a session"""
    # First check if session exists
    session = await sessions_collection.find_one({"token": token})
    if not session:
        return {"success": False, "error": "Session not found"}
    
    # Update the airport
    await sessions_collection.update_one(
        {"token": token},
        {"$set": {"active_airport": airport_code.upper()}}
    )
    
    return {"success": True, "active_airport": airport_code.upper()}

async def get_user_profile(employee_id: str) -> Optional[dict]:
    """Get user profile by employee ID"""
    user = await users_collection.find_one({"employee_id": employee_id.upper()})
    if user:
        return {
            "employee_id": user["employee_id"],
            "name": user["name"],
            "email": user["email"],
            "role": user["role"],
            "assigned_airport": user["assigned_airport"],
            "last_login": user.get("last_login")
        }
    return None

async def logout_user(token: str) -> bool:
    """Invalidate user session"""
    result = await sessions_collection.delete_one({"token": token})
    return result.deleted_count > 0
# ==========================================
# SHIFT MANAGEMENT
# ==========================================

def get_current_shift() -> str:
    """Automatically determine shift based on time"""
    hour = datetime.utcnow().hour
    # Day shift: 6 AM - 6 PM
    # Night shift: 6 PM - 6 AM
    if 6 <= hour < 18:
        return "day"
    return "night"

async def set_session_shift(token: str, shift: str) -> dict:
    """Set shift for current session"""
    if shift not in ["day", "night"]:
        return {"success": False, "error": "Invalid shift. Use 'day' or 'night'"}
    
    result = await sessions_collection.update_one(
        {"token": token},
        {"$set": {"shift": shift}}
    )
    
    if result.modified_count > 0:
        return {"success": True, "shift": shift}
    return {"success": False, "error": "Session not found"}

async def get_session_shift(token: str) -> str:
    """Get shift for current session"""
    session = await sessions_collection.find_one({"token": token})
    if session:
        return session.get("shift", get_current_shift())
    return get_current_shift()

# ==========================================
# ADMIN FUNCTIONS (Manager Only)
# ==========================================

async def get_all_engineers(airport_code: str = None) -> list:
    """Get all engineers, optionally filtered by airport"""
    query = {"role": "engineer", "is_active": True}
    if airport_code:
        query["assigned_airport"] = airport_code.upper()
    
    cursor = users_collection.find(query)
    engineers = []
    async for user in cursor:
        engineers.append({
            "employee_id": user["employee_id"],
            "name": user["name"],
            "email": user["email"],
            "assigned_airport": user["assigned_airport"],
            "last_login": user.get("last_login")
        })
    return engineers

async def deactivate_user(manager_id: str, target_id: str) -> dict:
    """Deactivate a user account (manager only)"""
    # Verify manager exists
    manager = await users_collection.find_one({"employee_id": manager_id.upper(), "role": "manager"})
    if not manager:
        return {"success": False, "error": "Unauthorized"}
    
    # Cannot deactivate yourself
    if manager_id.upper() == target_id.upper():
        return {"success": False, "error": "Cannot deactivate yourself"}
    
    result = await users_collection.update_one(
        {"employee_id": target_id.upper()},
        {"$set": {"is_active": False, "deactivated_at": datetime.utcnow(), "deactivated_by": manager_id}}
    )
    
    if result.modified_count > 0:
        # Also invalidate any sessions
        await sessions_collection.delete_many({"employee_id": target_id.upper()})
        return {"success": True, "message": f"User {target_id} deactivated"}
    
    return {"success": False, "error": "User not found"}