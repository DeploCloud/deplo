export const ADD_SERVER = /* GraphQL */ `
  mutation AddServerForMigration($input: AddServerInput!) {
    addServer(input: $input) {
      server {
        id
        name
        role
      }
      installCommand
    }
  }
`;

export const CHECK_HEALTH = /* GraphQL */ `
  mutation CheckMigrationServerHealth($id: ID!) {
    checkServerHealth(id: $id, force: true) {
      id
      status
      statusMessage
    }
  }
`;

export const CHANGE_ADDRESS = /* GraphQL */ `
  mutation SetMigrationMachineAddress(
    $url: String!
    $sourceId: ID!
    $id: ID!
    $address: String!
  ) {
    setMigrationMachineAddress(
      url: $url
      sourceId: $sourceId
      serverId: $id
      address: $address
    )
  }
`;

export const REISSUE = /* GraphQL */ `
  mutation ReissueMigrationBootstrap($id: ID!) {
    reissueServerBootstrap(id: $id) {
      server {
        id
        name
      }
      installCommand
    }
  }
`;
