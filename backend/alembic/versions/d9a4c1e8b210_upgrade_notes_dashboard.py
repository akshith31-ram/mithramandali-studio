"""upgrade notes for production control dashboard

Revision ID: d9a4c1e8b210
Revises: c8d2a7e4f110
Create Date: 2026-12-17 15:30:00.000000
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa


revision = "d9a4c1e8b210"
down_revision = "c8d2a7e4f110"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "notes",
        sa.Column("color_accent", sa.String(length=24), nullable=False, server_default="#D1A75A"),
    )
    op.add_column(
        "notes",
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
    )


def downgrade() -> None:
    op.drop_column("notes", "sort_order")
    op.drop_column("notes", "color_accent")
