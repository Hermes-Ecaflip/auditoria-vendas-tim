"""Add optimistic audit checkpoint revisions."""
from alembic import op
import sqlalchemy as sa

revision = "0003_audit_revision"
down_revision = "0002_audit_duration"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("audits", sa.Column("revision", sa.Integer(), nullable=False, server_default="1"))


def downgrade():
    op.drop_column("audits", "revision")
