import { AppRegistry } from 'react-native';
import 'expo-router/entry';
import { shareDownloadTask } from './src/services/shareDownloadTask';

// Started by the Android share receiver when a link is shared to ClipSave. It downloads the video
// without opening the app. The name must match TASK_NAME in ShareDownloadService.kt.
AppRegistry.registerHeadlessTask('ClipSaveShareDownload', () => shareDownloadTask);
