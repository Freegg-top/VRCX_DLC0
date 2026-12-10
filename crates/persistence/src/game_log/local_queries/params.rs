use crate::common::ParamsBuilder;
use crate::ownership::OwnerRowId;

pub(super) fn scoped_params(owner_id: OwnerRowId) -> ParamsBuilder {
    ParamsBuilder::new().set("owner_id", owner_id)
}
