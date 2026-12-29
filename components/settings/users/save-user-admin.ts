import { gqlAction } from "@/lib/graphql-client";
import type { GlobalUserDTO } from "@/lib/data/members/instance-users";

export function saveUserAdmin(
  user: GlobalUserDTO,
  patch: { isInstanceAdmin?: boolean; suspended?: boolean },
) {
  return gqlAction(
    `mutation ($input: UpdateUserAdminInput!) {
      updateUserAdmin(input: $input) { userId }
    }`,
    {
      input: {
        userId: user.userId,
        isInstanceAdmin: patch.isInstanceAdmin ?? user.isInstanceAdmin,
        suspended: patch.suspended ?? user.suspended,
        canExposePorts: user.canExposePorts,
        canMountHostVolumes: user.canMountHostVolumes,
        canConfigureTraefik: user.canConfigureTraefik,
      },
    },
  );
}
