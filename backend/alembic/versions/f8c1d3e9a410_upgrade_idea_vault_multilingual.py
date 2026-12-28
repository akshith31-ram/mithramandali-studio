"""upgrade idea vault with multilingual, heat, pin, attachments, promoted_targets, variant_of_id

Revision ID: f8c1d3e9a410
Revises: e7b9a2d4c310
Create Date: 2026-12-17 16:40:00.000000
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa


revision = "f8c1d3e9a410"
down_revision = "e7b9a2d4c310"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("ideas", sa.Column("language_tag", sa.String(length=20), nullable=False, server_default="tenglish"))
    op.add_column("ideas", sa.Column("heat_rating", sa.Integer(), nullable=False, server_default="2"))
    op.add_column("ideas", sa.Column("is_pinned", sa.Boolean(), nullable=False, server_default=sa.text("0")))
    op.add_column("ideas", sa.Column("attachments_json", sa.Text(), nullable=False, server_default="[]"))
    op.add_column("ideas", sa.Column("promoted_targets_json", sa.Text(), nullable=False, server_default="[]"))
    op.add_column("ideas", sa.Column("variant_of_id", sa.String(length=36), nullable=True))


def downgrade() -> None:
    op.drop_column("ideas", "variant_of_id")
    op.drop_column("ideas", "promoted_targets_json")
    op.drop_column("ideas", "attachments_json")
    op.drop_column("ideas", "is_pinned")
    op.drop_column("ideas", "heat_rating")
    op.drop_column("ideas", "language_tag")
