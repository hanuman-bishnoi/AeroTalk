BASE_PATH = os.getcwd()
export const getGroundServiceReport = async (aircraft, duration, distance, age) => {
  try {
    const response = await fetch(
      `${BASE_URL}/predict-consumables/?aircraft=${aircraft}&duration=${duration}&distance=${distance}&age=${age}`,
      { method: 'POST' }
    );
    const data = await response.json();
    return data;
  } catch (error) {
    console.error("Connection to AeroTalk Backend Failed:", error);
    return null;
  }
};