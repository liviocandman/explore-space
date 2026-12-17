import os
from loguru import logger
from sqlmodel import SQLModel
from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession
from sqlalchemy.orm import sessionmaker
from app.core.config import settings

from typing import AsyncGenerator, Optional

engine = None
AsyncSessionLocal = None

def create_db_engine(database_url: str):
    db_url = database_url
    connect_args = {}

    # asyncpg uses 'ssl' instead of 'sslmode'
    if "sslmode=disable" in db_url:
        db_url = db_url.replace("?sslmode=disable", "").replace("&sslmode=disable", "")
        connect_args["ssl"] = False
    elif "sslmode=require" in db_url:
        db_url = db_url.replace("?sslmode=require", "").replace("&sslmode=require", "")
        connect_args["ssl"] = "require"

    engine_kwargs = {
        "echo": False,
        "connect_args": connect_args,
        "pool_pre_ping": True,
    }
    if not db_url.startswith("sqlite"):
        engine_kwargs["pool_recycle"] = 300

    return create_async_engine(db_url, **engine_kwargs)


if settings.database_url:
    engine = create_db_engine(settings.database_url)
    AsyncSessionLocal = sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

async def init_db():
    if not engine:
        logger.info("[DB] DATABASE_URL not configured — skipping init")
        return
    
    env = os.getenv("SSE3D_ENV", "production")
    if env != "production":
        async with engine.begin() as conn:
            await conn.run_sync(SQLModel.metadata.create_all)
        logger.info("[DB] Development mode — schema created via create_all")
    else:
        logger.info("[DB] Production mode — schema managed by Alembic")

async def get_session() -> AsyncGenerator[Optional[AsyncSession], None]:
    if not AsyncSessionLocal:
        yield None
        return
    async with AsyncSessionLocal() as session:
        yield session
