"""Persist elapsed audit duration."""
from alembic import op
import sqlalchemy as sa

revision = "0002_audit_duration"
down_revision = "0001_central_schema"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("audits", sa.Column("duration_seconds", sa.Integer(), nullable=False, server_default="0"))


def downgrade():
    op.drop_column("audits", "duration_seconds")
