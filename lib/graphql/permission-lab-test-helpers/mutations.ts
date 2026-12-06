export const M = {
  redeploy: /* GraphQL */ `
    mutation ($appId: ID!) {
      redeploy(id: $appId) {
        id
      }
    }
  `,
  stopApp: /* GraphQL */ `
    mutation ($id: ID!) {
      stopApp(id: $id) {
        id
      }
    }
  `,
  renameApp: /* GraphQL */ `
    mutation ($id: ID!, $name: String!) {
      renameApp(id: $id, name: $name) {
        id
      }
    }
  `,
  deleteApp: /* GraphQL */ `
    mutation ($id: ID!) {
      deleteApp(id: $id)
    }
  `,
  deleteApps: /* GraphQL */ `
    mutation ($ids: [ID!]!) {
      deleteApps(ids: $ids)
    }
  `,
  upsertEnv: /* GraphQL */ `
    mutation ($input: UpsertEnvInput!) {
      upsertEnv(input: $input) {
        id
      }
    }
  `,
  addDomain: /* GraphQL */ `
    mutation ($appId: ID!, $name: String!) {
      addDomain(appId: $appId, name: $name) {
        id
      }
    }
  `,
  createApp: /* GraphQL */ `
    mutation ($input: CreateAppInput!) {
      createApp(input: $input) {
        id
      }
    }
  `,
  createFolder: /* GraphQL */ `
    mutation ($name: String!) {
      createFolder(name: $name) {
        id
      }
    }
  `,
  deleteFolder: /* GraphQL */ `
    mutation ($id: ID!, $deleteApps: Boolean) {
      deleteFolder(id: $id, deleteApps: $deleteApps)
    }
  `,
  createProject: /* GraphQL */ `
    mutation ($name: String!) {
      createProject(name: $name) {
        id
      }
    }
  `,
  deleteProject: /* GraphQL */ `
    mutation ($id: ID!) {
      deleteProject(id: $id, deleteApps: false)
    }
  `,
  createDatabase: /* GraphQL */ `
    mutation ($input: CreateDatabaseInput!) {
      createDatabase(input: $input) {
        id
      }
    }
  `,
  deleteDatabase: /* GraphQL */ `
    mutation ($id: ID!) {
      deleteDatabase(id: $id)
    }
  `,
  revealConnection: /* GraphQL */ `
    mutation ($id: ID!) {
      revealConnection(id: $id)
    }
  `,
  addMember: /* GraphQL */ `
    mutation ($input: AddMemberInput!) {
      addExistingMember(input: $input) {
        userId
        roleId
      }
    }
  `,
  removeMember: /* GraphQL */ `
    mutation ($userId: ID!) {
      removeMember(userId: $userId)
    }
  `,
  updateMember: /* GraphQL */ `
    mutation ($input: UpdateMemberInput!) {
      updateMember(input: $input) {
        userId
      }
    }
  `,
  setMemberAccess: /* GraphQL */ `
    mutation ($input: SetMemberAccessInput!) {
      setMemberAccess(input: $input) {
        teamId
        customCapabilities
        granular
      }
    }
  `,
  addUserToTeam: /* GraphQL */ `
    mutation ($input: UserTeamInput!) {
      addUserToTeam(input: $input) {
        teamId
      }
    }
  `,
  removeUserFromTeam: /* GraphQL */ `
    mutation ($input: UserTeamInput!) {
      removeUserFromTeam(input: $input) {
        teamId
      }
    }
  `,
  setUserTeamAccess: /* GraphQL */ `
    mutation ($input: SetUserTeamAccessInput!) {
      setUserTeamAccess(input: $input) {
        teamId
        granular
      }
    }
  `,
  createRole: /* GraphQL */ `
    mutation ($input: CreateRoleInput!) {
      createRole(input: $input) {
        id
      }
    }
  `,
  updateRole: /* GraphQL */ `
    mutation ($input: UpdateRoleInput!) {
      updateRole(input: $input)
    }
  `,
  deleteRole: /* GraphQL */ `
    mutation ($id: ID!) {
      deleteRole(id: $id)
    }
  `,
  createToken: /* GraphQL */ `
    mutation ($input: CreateTokenInput!) {
      createToken(input: $input) {
        raw
        token {
          id
        }
      }
    }
  `,
  rotateToken: /* GraphQL */ `
    mutation ($id: ID!, $expiresAt: String) {
      rotateToken(id: $id, expiresAt: $expiresAt) {
        raw
        token {
          id
        }
      }
    }
  `,
  updateTeam: /* GraphQL */ `
    mutation ($input: UpdateTeamInput!) {
      updateTeam(input: $input) {
        id
      }
    }
  `,
  deleteTeam: /* GraphQL */ `
    mutation ($teamId: ID!) {
      deleteTeam(teamId: $teamId)
    }
  `,
  switchTeam: /* GraphQL */ `
    mutation ($teamId: ID!) {
      switchTeam(teamId: $teamId)
    }
  `,
  setFolderAccess: /* GraphQL */ `
    mutation ($folderId: ID!, $userId: ID!, $capabilities: [String!]!) {
      setFolderAccess(
        folderId: $folderId
        userId: $userId
        capabilities: $capabilities
      ) {
        userId
        capabilities
      }
    }
  `,
  moveAppToFolder: /* GraphQL */ `
    mutation ($appId: ID!, $folderId: ID) {
      moveAppToFolder(id: $appId, folderId: $folderId)
    }
  `,
  moveAppsToFolder: /* GraphQL */ `
    mutation ($appIds: [ID!]!, $folderId: ID) {
      moveAppsToFolder(appIds: $appIds, folderId: $folderId)
    }
  `,
  rollback: /* GraphQL */ `
    mutation ($deploymentId: ID!) {
      rollbackDeployment(deploymentId: $deploymentId) {
        id
      }
    }
  `,
  cancel: /* GraphQL */ `
    mutation ($id: ID!) {
      cancelDeployment(id: $id)
    }
  `,
};

export const envInput = (appId: string) => ({
  input: { appId, key: "LAB_KEY", value: "1", type: "plain" },
});
export const newApp = (
  name: string,
  placement: Record<string, string> = {},
) => ({
  input: { name, source: "UPLOAD", ...placement },
});
