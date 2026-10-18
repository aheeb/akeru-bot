import { StackActions, useNavigation } from "@react-navigation/native";
import { useCallback } from "react";

import { useProjects } from "../../state/entities";
import { useMobileProjectGroupingSettings } from "../../state/project-grouping";
import { buildHomeProjectScopes } from "./homeThreadList";
import { projectChatEntry } from "./project-chat-entry";

/**
 * Opens a new project chat (a coding chat without a bot). `replace` swaps the
 * current sheet for it, as the bot picker does; a share id carries shared
 * content into the project draft.
 */
export function useOpenProjectChat() {
  const navigation = useNavigation();
  const projects = useProjects();
  const { sidebarProjectGroupingMode } = useMobileProjectGroupingSettings();
  return useCallback(
    (options: { readonly replace?: boolean; readonly incomingShareId?: string } = {}) => {
      const entry = projectChatEntry(
        buildHomeProjectScopes({
          projects,
          environmentId: null,
          projectGroupingMode: sidebarProjectGroupingMode,
        }),
        options.incomingShareId,
      );
      if (options.replace) {
        navigation.dispatch(StackActions.replace("NewTaskSheet", entry));
        return;
      }
      navigation.navigate("NewTaskSheet", entry);
    },
    [navigation, projects, sidebarProjectGroupingMode],
  );
}
